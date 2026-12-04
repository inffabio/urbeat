using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Subscriptions;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Payments;

namespace Urbeat.Infrastructure.Services;

/// <summary>
/// Cria o pagamento da mensalidade no Mercado Pago e reconcilia a cobrança. O
/// valor cobrado é sempre o persistido na cobrança: o navegador só escolhe PIX
/// ou cartão e, no cartão, envia o token gerado pelo Payment Brick.
/// </summary>
public sealed class SellerSubscriptionPaymentService : ISellerSubscriptionPaymentService
{
    private const int MaxInstallments = 12;

    /// <summary>
    /// Tentativas de aplicar a verificação manual antes de devolver o estado persistido. O
    /// webhook derruba a entrega para o gateway reenviar; aqui existe um lojista esperando resposta.
    /// </summary>
    private const int MaxVerifyApplyAttempts = 2;
    private const string PixPaymentMethodId = "pix";
    private const string PixPaymentTypeId = "bank_transfer";
    private const string CreditCardPaymentTypeId = "credit_card";

    /// <summary>
    /// Código do Mercado Pago que indica que a order ficou presa sob a chave de idempotência e a
    /// única saída é repetir com uma chave diferente.
    /// </summary>
    private const string OrderInconsistentStateCode = "order_inconsistent_state";

    private readonly ApplicationDbContext _dbContext;
    private readonly IMercadoPagoCheckoutAdapter _mercadoPagoAdapter;
    private readonly ISubscriptionPaymentReconciler _reconciler;
    private readonly MercadoPagoOptions _mercadoPagoOptions;
    private readonly IEfUnitOfWork _efUnitOfWork;
    private readonly ILogger<SellerSubscriptionPaymentService> _logger;

    public SellerSubscriptionPaymentService(
        ApplicationDbContext dbContext,
        IMercadoPagoCheckoutAdapter mercadoPagoAdapter,
        ISubscriptionPaymentReconciler reconciler,
        IOptions<MercadoPagoOptions> mercadoPagoOptions,
        IEfUnitOfWork efUnitOfWork,
        ILogger<SellerSubscriptionPaymentService> logger)
    {
        _dbContext = dbContext;
        _mercadoPagoAdapter = mercadoPagoAdapter;
        _reconciler = reconciler;
        _mercadoPagoOptions = mercadoPagoOptions.Value;
        _efUnitOfWork = efUnitOfWork;
        _logger = logger;
    }

    public async Task<SubscriptionPaymentBrickConfigurationDto?> GetPaymentBrickConfigurationAsync(
        Guid sellerUserId,
        Guid chargeId,
        CancellationToken cancellationToken = default)
    {
        var charge = await FindOwnedChargeAsync(sellerUserId, chargeId, tracking: false, cancellationToken);

        if (charge is null || !SubscriptionChargeMapping.IsPayable(charge, DateTime.UtcNow))
        {
            return null;
        }

        if (_mercadoPagoOptions.SandboxEnabled)
        {
            return BuildSandboxBrickConfiguration(charge);
        }

        var payerEmail = await ResolvePayerEmailAsync(sellerUserId, cancellationToken);
        if (string.IsNullOrWhiteSpace(payerEmail))
        {
            _logger.LogWarning(
                "Seller {SellerUserId} has no e-mail; the Mercado Pago payment brick cannot be configured.",
                sellerUserId);
            return null;
        }

        return new SubscriptionPaymentBrickConfigurationDto
        {
            PublicKey = _mercadoPagoOptions.PublicKey,
            ChargeId = charge.Id,
            PlanName = charge.PlanNameSnapshot,
            Amount = charge.Amount,
            AmountInCents = ToAmountInCents(charge.Amount),
            PayerEmail = payerEmail,
            MaxInstallments = MaxInstallments
        };
    }

    /// <summary>
    /// Brick do ambiente de teste. Usa a chave pública de teste e o comprador de teste como payer,
    /// porque o Mercado Pago recusa um pagamento de teste cujo payer pertença ao ambiente real. A
    /// configuração de sandbox incompleta falha fechada: o Brick não é oferecido e nada cai para as
    /// credenciais de produção.
    /// </summary>
    private SubscriptionPaymentBrickConfigurationDto? BuildSandboxBrickConfiguration(SellerSubscriptionCharge charge)
    {
        if (ResolveSandboxConfigurationError() is not null)
        {
            return null;
        }

        return new SubscriptionPaymentBrickConfigurationDto
        {
            PublicKey = _mercadoPagoOptions.SandboxPublicKey,
            ChargeId = charge.Id,
            PlanName = charge.PlanNameSnapshot,
            Amount = charge.Amount,
            AmountInCents = ToAmountInCents(charge.Amount),
            PayerEmail = _mercadoPagoOptions.SandboxPayerEmail,
            PayerFirstName = NullIfBlank(_mercadoPagoOptions.SandboxPayerFirstName),
            PayerLastName = NullIfBlank(_mercadoPagoOptions.SandboxPayerLastName),
            MaxInstallments = MaxInstallments,
            IsSandbox = true
        };
    }

    public async Task<CreateSubscriptionChargePaymentResultDto> CreatePaymentAsync(
        Guid sellerUserId,
        Guid chargeId,
        CreateSubscriptionChargePaymentRequestDto request,
        string? ipAddress,
        CancellationToken cancellationToken = default)
    {
        await using var transaction = _dbContext.Database.IsRelational()
            ? await _dbContext.Database.BeginTransactionAsync(cancellationToken)
            : null;

        if (transaction is not null)
        {
            // Serializa tentativas concorrentes (duplo clique, webhook e polling) da mesma
            // cobrança para que só uma criação de pagamento aconteça. O lock é mantido durante a
            // chamada ao gateway de propósito: liberá-lo antes permitiria duas criações para o
            // mesmo ciclo quando o `LastPaymentAttemptAtUtc` muda no meio da requisição, e um
            // pagamento duplicado no Mercado Pago é dinheiro cobrado duas vezes. O custo é o lock
            // durar o tempo da requisição e só afetar quem tenta pagar esta mesma cobrança.
            await AcquireLockAsync($"subscription-charge:{chargeId}", cancellationToken);
        }

        var charge = await FindOwnedChargeAsync(sellerUserId, chargeId, tracking: true, cancellationToken);

        if (charge is null)
        {
            return new CreateSubscriptionChargePaymentResultDto { NotFound = true };
        }

        var now = DateTime.UtcNow;

        if (!SubscriptionChargeMapping.IsPayable(charge, now))
        {
            return new CreateSubscriptionChargePaymentResultDto
            {
                Conflict = true,
                ConflictReason = SubscriptionChargeMapping.BuildStatusLabel(charge, now)
            };
        }

        var validationError = ValidateRequest(request);
        if (validationError is not null)
        {
            return new CreateSubscriptionChargePaymentResultDto { ValidationError = validationError };
        }

        var payerEmail = await ResolvePayerEmailAsync(sellerUserId, cancellationToken);
        if (string.IsNullOrWhiteSpace(payerEmail))
        {
            return new CreateSubscriptionChargePaymentResultDto
            {
                ValidationError = "A conta do lojista não possui e-mail para o pagamento."
            };
        }

        var (paymentMethodId, paymentTypeId, payerCpf) = ResolvePaymentMethod(request);

        var useSandbox = _mercadoPagoOptions.SandboxEnabled;
        string? payerFirstName = null;
        string? payerLastName = null;

        if (useSandbox)
        {
            var sandboxError = ResolveSandboxConfigurationError();
            if (sandboxError is not null)
            {
                return new CreateSubscriptionChargePaymentResultDto { ValidationError = sandboxError };
            }

            // O pagamento de teste precisa de um payer do ambiente de teste: o e-mail e o CPF reais
            // do lojista fariam o Mercado Pago recusar a cobrança ("One of the parties is a test user").
            payerEmail = _mercadoPagoOptions.SandboxPayerEmail;
            payerFirstName = NullIfBlank(_mercadoPagoOptions.SandboxPayerFirstName);
            payerLastName = NullIfBlank(_mercadoPagoOptions.SandboxPayerLastName);
            payerCpf = NormalizeCpf(_mercadoPagoOptions.SandboxPayerCpf) ?? payerCpf;
        }

        // O ambiente da tentativa fica gravado antes da chamada: é ele que decide por qual
        // credencial a verificação manual e o webhook releem este pagamento. Gravar aqui (e não só
        // no sucesso) também cobre a falha de transporte, em que uma order pode ter sido criada.
        charge.IsSandbox = useSandbox;

        var description = BuildDescription(charge);

        // A chave de idempotência é calculada uma única vez por tentativa e só gira quando o
        // gateway afirma que a tentativa anterior não valeu (recusa explícita 4xx ou order
        // inconsistente). Assim um replay do mesmo POST continua deduplicado, mas uma recusa não
        // deixa o lojista preso à chave envenenada para sempre.
        var attemptStamp = charge.LastPaymentAttemptAtUtc;
        var idempotencyKey = BuildIdempotencyKey(charge.Id, attemptStamp);
        var keyRotated = false;

        MercadoPagoOrderPaymentRequest BuildGatewayRequest(string key) => new()
        {
            Amount = charge.Amount,
            Description = description,
            ExternalReference = charge.Id.ToString(),
            PayerEmail = payerEmail,
            PayerFirstName = payerFirstName,
            PayerLastName = payerLastName,
            PayerCpf = payerCpf,
            PaymentMethodId = paymentMethodId,
            PaymentTypeId = paymentTypeId,
            Token = request.CardToken,
            // Parcelas são campo de cartão na Orders API; o PIX não leva o campo.
            Installments = request.PaymentMethod == SubscriptionPaymentMethod.CreditCard
                ? request.Installments ?? 1
                : null,
            IdempotencyKey = key
        };

        MercadoPagoOrderPaymentResult gatewayResult;
        try
        {
            // `IssuerId` não é encaminhado: a Orders API não o aceita dentro de `payment_method`.
            // A expiração do PIX também não vem do navegador: o adapter aplica
            // `Payment.MercadoPagoPixExpirationMinutes` (dashboard, com fallback em
            // `MercadoPago:PixExpirationMinutes`) em `transactions.payments[].expiration_time` e usa
            // o mesmo valor no fallback de `ExpiresAtUtc`; sem a configuração o gateway mantém o
            // padrão de 24 h.
            gatewayResult = await _mercadoPagoAdapter.CreateOrderPaymentAsync(
                BuildGatewayRequest(idempotencyKey),
                useSandbox,
                cancellationToken);
        }
        catch (MercadoPagoOrderConflictException conflict) when (conflict.Code == OrderInconsistentStateCode)
        {
            // O Mercado Pago guardou a order inconsistente sob esta chave e instrui "use a
            // different idempotency key". Gira a chave e repete uma única vez; sem commit entre
            // as chamadas o advisory lock continua valendo e nenhuma outra criação pode entrar.
            _logger.LogWarning(
                conflict,
                "Mercado Pago reported order_inconsistent_state for subscription charge {ChargeId}; retrying with a new idempotency key.",
                charge.Id);

            attemptStamp = AdvancePaymentAttempt(charge.LastPaymentAttemptAtUtc, DateTime.UtcNow);
            idempotencyKey = BuildIdempotencyKey(charge.Id, attemptStamp);
            keyRotated = true;

            try
            {
                gatewayResult = await _mercadoPagoAdapter.CreateOrderPaymentAsync(
                    BuildGatewayRequest(idempotencyKey),
                    useSandbox,
                    cancellationToken);
            }
            catch (MercadoPagoOrderConflictException retryConflict)
            {
                // O 409 é estado interno do gateway, não erro do lojista: devolve como
                // indisponibilidade transitória. A marca persistida fica posterior à chave
                // rejeitada — o próprio 409 garante que nada foi criado —, então o próximo POST
                // usa outra chave em vez de repetir a order travada.
                _logger.LogWarning(
                    retryConflict,
                    "Mercado Pago kept the order of subscription charge {ChargeId} inconsistent after the idempotency key rotation ({Code}).",
                    charge.Id,
                    retryConflict.Code);

                attemptStamp = AdvancePaymentAttempt(attemptStamp, DateTime.UtcNow);
                await PersistPaymentAttemptAsync(charge, attemptStamp.Value, transaction, cancellationToken);
                return GatewayUnavailableResult();
            }
            catch (HttpRequestException retryException)
            {
                var transportFailure = IsTransportFailure(retryException);
                if (!transportFailure)
                {
                    // A recusa explícita garante que nenhuma order ficou viva; a marca persistida
                    // fica posterior à chave recusada para o próximo POST não repeti-la.
                    attemptStamp = AdvancePaymentAttempt(attemptStamp, DateTime.UtcNow);
                    await PersistPaymentAttemptAsync(charge, attemptStamp.Value, transaction, cancellationToken);
                }
                else
                {
                    await PersistSandboxFlagAsync(charge, transaction, cancellationToken);
                }

                _logger.LogWarning(
                    retryException,
                    "Mercado Pago rejected the subscription charge {ChargeId} payment retry ({StatusCode}).",
                    charge.Id,
                    retryException.StatusCode);

                return GatewayErrorResult(transportFailure);
            }
            catch (InvalidOperationException retryException)
            {
                // Mesmo desfecho do primeiro POST (token ausente ou resposta 200 malformada):
                // indisponibilidade transitória, nunca 500.
                _logger.LogError(retryException, "Mercado Pago could not create the subscription charge {ChargeId} payment on the retry.", charge.Id);
                await PersistSandboxFlagAsync(charge, transaction, cancellationToken);
                return new CreateSubscriptionChargePaymentResultDto
                {
                    GatewayError = "Pagamento indisponível no momento.",
                    GatewayUnavailable = true
                };
            }
        }
        catch (MercadoPagoOrderConflictException conflict)
        {
            // 409 com outro código: estado interno do gateway. Sem retry, mas gira a chave para
            // que a próxima tentativa não dependa de uma order que o gateway já recusou.
            _logger.LogWarning(
                conflict,
                "Mercado Pago returned order conflict {Code} for subscription charge {ChargeId}.",
                conflict.Code,
                charge.Id);

            attemptStamp = AdvancePaymentAttempt(charge.LastPaymentAttemptAtUtc, DateTime.UtcNow);
            await PersistPaymentAttemptAsync(charge, attemptStamp.Value, transaction, cancellationToken);
            return GatewayUnavailableResult();
        }
        catch (HttpRequestException exception)
        {
            var transportFailure = IsTransportFailure(exception);
            if (!transportFailure)
            {
                // Recusa explícita (4xx) garante que nenhuma order ficou viva: girar a marca é
                // seguro e impede que a chave de uma recusa bloqueie as próximas tentativas.
                attemptStamp = AdvancePaymentAttempt(charge.LastPaymentAttemptAtUtc, DateTime.UtcNow);
                await PersistPaymentAttemptAsync(charge, attemptStamp.Value, transaction, cancellationToken);
            }
            else
            {
                // Uma order de teste pode ter sido criada antes de a resposta se perder: o flag
                // precisa sobreviver à requisição para a releitura (webhook, verificação, PIX)
                // usar a credencial de teste em vez da de produção.
                await PersistSandboxFlagAsync(charge, transaction, cancellationToken);
            }

            _logger.LogWarning(
                exception,
                "Mercado Pago rejected the subscription charge {ChargeId} payment request ({StatusCode}).",
                charge.Id,
                exception.StatusCode);

            return GatewayErrorResult(transportFailure);
        }
        catch (InvalidOperationException exception)
        {
            // EnsureSimulationAllowed: sem token de plataforma e sem simulação habilitada. A
            // resposta 200 malformada também cai aqui e pode ter criado uma order; gravar o flag
            // mantém a releitura no ambiente correto.
            _logger.LogError(exception, "Mercado Pago is not configured for subscription charges.");
            await PersistSandboxFlagAsync(charge, transaction, cancellationToken);
            return new CreateSubscriptionChargePaymentResultDto
            {
                GatewayError = "Pagamento indisponível no momento.",
                GatewayUnavailable = true
            };
        }

        var payment = new SubscriptionGatewayPayment(
            gatewayResult.OrderId,
            gatewayResult.Status,
            gatewayResult.StatusDetail,
            gatewayResult.Amount,
            gatewayResult.CurrencyId,
            gatewayResult.PaymentMethodId ?? paymentMethodId,
            gatewayResult.PaymentTypeId ?? paymentTypeId,
            charge.Id.ToString(),
            gatewayResult.QrCode,
            gatewayResult.QrCodeBase64,
            gatewayResult.TicketUrl,
            gatewayResult.ExpiresAtUtc,
            PaidAtUtc: null,
            gatewayResult.IsSimulated,
            gatewayResult.RawPayload);

        await _reconciler.ApplyAsync(charge.Id, payment, ipAddress, cancellationToken);

        // Persiste a chave que efetivamente criou a order: quando houve rotação é a marca girativa
        // do retry; sem rotação é o instante da tentativa atual, como antes.
        charge.LastPaymentAttemptAtUtc = keyRotated ? attemptStamp : now;
        charge.MarkAsUpdated();

        try
        {
            await _efUnitOfWork.SaveChangesAsync(cancellationToken);

            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }
        }
        catch (DbUpdateConcurrencyException exception)
        {
            // Outra execução (webhook do Mercado Pago ou polling) alterou a cobrança entre a
            // leitura e a gravação. O pagamento já existe no gateway, mas a decisão sobre o
            // estado pertence a quem venceu a corrida: descarta a escrita e relê o estado real.
            _logger.LogWarning(
                exception,
                "Subscription charge {ChargeId} payment creation lost a concurrency race; returning the persisted state.",
                chargeId);

            if (transaction is not null)
            {
                await transaction.RollbackAsync(cancellationToken);
            }

            return await ReloadResponseAsync(sellerUserId, chargeId, gatewayResult, cancellationToken);
        }
        catch (DbUpdateException exception) when (IsUniqueViolation(exception))
        {
            // O webhook processou o mesmo pagamento primeiro: o estado já está aplicado.
            if (transaction is not null)
            {
                await transaction.RollbackAsync(cancellationToken);
            }

            return await ReloadResponseAsync(sellerUserId, chargeId, gatewayResult, cancellationToken);
        }

        return new CreateSubscriptionChargePaymentResultDto
        {
            Response = BuildResponse(charge, gatewayResult)
        };
    }

    /// <summary>
    /// Descarta o que esta requisição tinha em memória e devolve o estado persistido pelo
    /// vencedor da corrida, para que o lojista veja o resultado real em vez de um erro.
    /// </summary>
    private async Task<CreateSubscriptionChargePaymentResultDto> ReloadResponseAsync(
        Guid sellerUserId,
        Guid chargeId,
        MercadoPagoOrderPaymentResult gatewayResult,
        CancellationToken cancellationToken)
    {
        _dbContext.ChangeTracker.Clear();

        var reconciled = await FindOwnedChargeAsync(sellerUserId, chargeId, tracking: false, cancellationToken);
        if (reconciled is null)
        {
            return new CreateSubscriptionChargePaymentResultDto { NotFound = true };
        }

        return new CreateSubscriptionChargePaymentResultDto
        {
            Response = BuildResponse(reconciled, gatewayResult)
        };
    }

    public async Task<CurrentSubscriptionChargeDto?> GetChargeAsync(
        Guid sellerUserId,
        Guid chargeId,
        CancellationToken cancellationToken = default)
    {
        var charge = await FindOwnedChargeAsync(sellerUserId, chargeId, tracking: false, cancellationToken);
        return charge is null ? null : SubscriptionChargeMapping.ToDto(charge, DateTime.UtcNow);
    }

    /// <summary>
    /// Consulta o gateway e aplica o estado devolvido à cobrança. Não usa advisory lock: o lock de
    /// <see cref="CreatePaymentAsync"/> existe para impedir duas criações de pagamento (dinheiro
    /// cobrado duas vezes); aqui só se lê o gateway e se aplica o que ele já decidiu, e a gravação
    /// é protegida pelo <c>ConcurrencyStamp</c> e pelo <c>EventKey</c> como no webhook.
    /// </summary>
    public async Task<VerifySubscriptionChargeResultDto> VerifyChargeAsync(
        Guid sellerUserId,
        Guid chargeId,
        string? ipAddress,
        CancellationToken cancellationToken = default)
    {
        var charge = await FindOwnedChargeAsync(sellerUserId, chargeId, tracking: false, cancellationToken);

        if (charge is null)
        {
            return new VerifySubscriptionChargeResultDto { NotFound = true };
        }

        // Nada a consultar: a cobrança já terminou, ou o gateway ainda não criou pagamento.
        if (charge.Status is SellerSubscriptionChargeStatus.Paid or SellerSubscriptionChargeStatus.Cancelled)
        {
            return BuildVerifyResult(charge, gatewayChecked: false, notice: null);
        }

        if (string.IsNullOrWhiteSpace(charge.GatewayPaymentId))
        {
            return BuildVerifyResult(
                charge,
                gatewayChecked: false,
                notice: "Ainda não existe um pagamento criado para esta cobrança.");
        }

        var gatewayPaymentId = charge.GatewayPaymentId;
        var isLegacyPaymentId = MercadoPagoPaymentMapping.LooksLikeLegacyPaymentId(gatewayPaymentId);

        MercadoPagoPaymentDetails? legacyDetails = null;
        MercadoPagoOrderDetails? orderDetails = null;

        try
        {
            if (isLegacyPaymentId)
            {
                // Cobrança anterior à Orders API: o id gravado veio de `POST /v1/payments` e só o
                // endpoint legado sabe lê-lo. Esse caminho sempre foi de produção — uma cobrança de
                // sandbox nasce na Orders API e o id dela é alfanumérico. Mesma regra do webhook:
                // usar charge.IsSandbox aqui releria um id de produção com credencial de teste e o
                // devolveria como "ainda não reconhecido" quando a cobrança tivesse recebido uma
                // tentativa de sandbox depois do pagamento legado.
                legacyDetails = await _mercadoPagoAdapter.GetPaymentDetailsAsync(
                    gatewayPaymentId,
                    storeId: null,
                    useSandbox: false,
                    cancellationToken);
            }
            else
            {
                orderDetails = await _mercadoPagoAdapter.GetOrderDetailsAsync(
                    gatewayPaymentId,
                    useSandbox: charge.IsSandbox,
                    cancellationToken);
            }
        }
        catch (HttpRequestException exception) when (exception.StatusCode == HttpStatusCode.NotFound)
        {
            // Id válido para o gateway mas desconhecido para estas credenciais (por exemplo, uma
            // order criada em outro ambiente). Não é falha do lojista nem do servidor.
            return BuildVerifyResult(
                charge,
                gatewayChecked: false,
                notice: "O Mercado Pago ainda não reconhece este pagamento. Aguarde alguns instantes e verifique novamente.",
                unverifiable: true);
        }
        catch (HttpRequestException exception) when (isLegacyPaymentId && IsCredentialRefusal(exception))
        {
            // A aplicação está registrada para a Orders API e recusa o endpoint legado: este id
            // nunca ficará legível com as credenciais atuais e a repetição não muda nada.
            _logger.LogWarning(
                exception,
                "Mercado Pago refused the legacy payment lookup of subscription charge {ChargeId} ({StatusCode}); only the webhook can confirm it.",
                chargeId,
                exception.StatusCode);

            return BuildVerifyResult(
                charge,
                gatewayChecked: false,
                notice: "Este pagamento antigo não pode ser consultado agora. A confirmação chega automaticamente assim que o Mercado Pago aprovar.",
                unverifiable: true);
        }
        catch (Exception exception) when (exception is HttpRequestException or InvalidOperationException)
        {
            // Verificação nunca falha por dado do navegador: é indisponibilidade transitória do
            // gateway ou resposta ilegível, e o lojista pode tentar de novo.
            _logger.LogWarning(
                exception,
                "Mercado Pago could not be queried for subscription charge {ChargeId} payment {PaymentId}.",
                chargeId,
                gatewayPaymentId);

            return new VerifySubscriptionChargeResultDto
            {
                GatewayUnavailable = true,
                GatewayError = "Não foi possível consultar o pagamento no Mercado Pago agora. Tente novamente em instantes."
            };
        }

        var payment = legacyDetails is not null
            ? MercadoPagoPaymentMapping.ToSubscriptionGatewayPayment(legacyDetails)
            : MercadoPagoPaymentMapping.ToSubscriptionGatewayPayment(orderDetails!);

        await ApplyAndSaveAsync(chargeId, payment, ipAddress, cancellationToken);

        // Relê o estado persistido: quem venceu a corrida (webhook ou polling) pode ter aplicado
        // outra transição, e a resposta precisa ser a do banco, não a deste objeto em memória.
        var reconciled = await FindOwnedChargeAsync(sellerUserId, chargeId, tracking: false, cancellationToken)
            ?? charge;

        return BuildVerifyResult(reconciled, gatewayChecked: true, notice: BuildVerifyNotice(reconciled));
    }

    /// <summary>
    /// Cancela no Mercado Pago o PIX em aberto para liberar o pagamento com cartão sem esperar a
    /// expiração. Usa o mesmo lock de <see cref="CreatePaymentAsync"/>: o cancelamento compete com
    /// a criação de um novo pagamento pela mesma cobrança e, sem serialização, um cartão poderia
    /// nascer enquanto o PIX ainda está vivo. Nada é criado no gateway aqui, então perder a corrida
    /// não duplica cobrança — o vencedor aplica a transição e a resposta relê o banco.
    /// </summary>
    public async Task<CancelSubscriptionChargePixResultDto> CancelPixAsync(
        Guid sellerUserId,
        Guid chargeId,
        string? ipAddress,
        CancellationToken cancellationToken = default)
    {
        await using var transaction = _dbContext.Database.IsRelational()
            ? await _dbContext.Database.BeginTransactionAsync(cancellationToken)
            : null;

        if (transaction is not null)
        {
            await AcquireLockAsync($"subscription-charge:{chargeId}", cancellationToken);
        }

        var charge = await FindOwnedChargeAsync(sellerUserId, chargeId, tracking: true, cancellationToken);

        if (charge is null)
        {
            return new CancelSubscriptionChargePixResultDto { NotFound = true };
        }

        // Estados terminais ou sem pagamento vivo: o desfecho já está decidido e o gateway não é
        // consultado. Repetir o POST devolve a mesma resposta, o que torna o botão seguro.
        switch (charge.Status)
        {
            case SellerSubscriptionChargeStatus.Paid:
                return BuildCancelResult(
                    charge,
                    gatewayChecked: false,
                    notice: "Pagamento confirmado. Sua assinatura está em dia.");
            case SellerSubscriptionChargeStatus.Cancelled:
                return BuildCancelResult(
                    charge,
                    gatewayChecked: false,
                    notice: "Esta cobrança está cancelada.");
            case SellerSubscriptionChargeStatus.AwaitingGateway:
                return BuildCancelResult(
                    charge,
                    gatewayChecked: false,
                    notice: "Não existe um PIX em aberto para cancelar.");
            case SellerSubscriptionChargeStatus.Failed:
                return BuildCancelResult(
                    charge,
                    gatewayChecked: false,
                    notice: "O pagamento anterior não está mais em andamento; você já pode pagar com cartão.");
        }

        // A partir daqui a cobrança está em Pending: só o pagamento vigente pode ser cancelado.
        if (string.IsNullOrWhiteSpace(charge.GatewayPaymentId))
        {
            return ConflictCancelResult("Não há um PIX em andamento para cancelar.");
        }

        if (!SubscriptionChargeMapping.IsPix(charge))
        {
            // Cartão em análise não tem cancelamento: o Mercado Pago ainda pode aprová-lo, e
            // liberar outra forma de pagamento duplicaria a cobrança.
            return ConflictCancelResult(
                "Este pagamento está em análise e não pode ser cancelado; aguarde a confirmação do Mercado Pago.");
        }

        if (MercadoPagoPaymentMapping.LooksLikeLegacyPaymentId(charge.GatewayPaymentId))
        {
            // Id numérico veio de `POST /v1/payments`, que não tem cancelamento na Orders API;
            // este PIX só termina pela expiração registrada.
            return ConflictCancelResult(
                "Este pagamento antigo não pode ser cancelado automaticamente; aguarde a expiração.");
        }

        var gatewayPaymentId = charge.GatewayPaymentId;
        MercadoPagoOrderDetails details;

        try
        {
            details = await _mercadoPagoAdapter.CancelOrderAsync(
                gatewayPaymentId,
                charge.IsSandbox,
                cancellationToken);
        }
        catch (MercadoPagoOrderConflictException conflict)
        {
            // Subclasse de HttpRequestException: o catch específico precisa vir primeiro. O PIX
            // pode continuar vivo, então a tela não deve liberar o cartão.
            _logger.LogWarning(
                conflict,
                "Mercado Pago refused to cancel the PIX of subscription charge {ChargeId} ({Code}).",
                chargeId,
                conflict.Code);

            return ConflictCancelResult(
                "O Mercado Pago não permitiu cancelar este PIX agora. Tente novamente em instantes.");
        }
        catch (Exception exception) when (exception is HttpRequestException or InvalidOperationException)
        {
            // Falha de transporte ou configuração: o PIX continua como estava e o lojista pode
            // repetir o mesmo POST.
            _logger.LogWarning(
                exception,
                "Mercado Pago could not cancel the PIX of subscription charge {ChargeId} payment {PaymentId}.",
                chargeId,
                gatewayPaymentId);

            return new CancelSubscriptionChargePixResultDto
            {
                GatewayUnavailable = true,
                GatewayError = "Não foi possível cancelar o PIX no Mercado Pago agora. Tente novamente em instantes."
            };
        }

        var payment = MercadoPagoPaymentMapping.ToSubscriptionGatewayPayment(details) with
        {
            // O GET seguinte ao cancelamento pode omitir o meio de pagamento; sem o fallback da
            // cobrança o `ApplyFailed` não reconhece o PIX e rebaixaria a cobrança a Failed em vez
            // de devolvê-la para AwaitingGateway.
            PaymentMethodId = details.PaymentMethodId ?? charge.GatewayPaymentMethodId,
            PaymentTypeId = details.PaymentTypeId ?? charge.GatewayPaymentTypeId
        };

        var applied = await _reconciler.ApplyAsync(chargeId, payment, ipAddress, cancellationToken);

        // A marca da tentativa gira quando a cobrança voltou a aceitar pagamento: o gateway ainda
        // guarda a order sob a chave do PIX cancelado, e a criação do cartão com a mesma chave
        // receberia a order morta em vez de uma nova. Quando o reconciliador não aplicou, o
        // webhook já registrou o mesmo evento e o estado real está no banco.
        var resultingStatus = applied
            ? charge.Status
            : await LoadPersistedStatusAsync(chargeId, cancellationToken) ?? charge.Status;

        if (resultingStatus == SellerSubscriptionChargeStatus.AwaitingGateway)
        {
            charge.LastPaymentAttemptAtUtc = AdvancePaymentAttempt(charge.LastPaymentAttemptAtUtc, DateTime.UtcNow);
            charge.MarkAsUpdated();
        }

        try
        {
            await _efUnitOfWork.SaveChangesAsync(cancellationToken);

            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }
        }
        catch (DbUpdateConcurrencyException exception)
        {
            // O webhook decidiu o estado da cobrança entre a leitura e a gravação. O cancelamento
            // no gateway já aconteceu; a resposta é o estado persistido pelo vencedor.
            _logger.LogWarning(
                exception,
                "Subscription charge {ChargeId} PIX cancellation lost a concurrency race; returning the persisted state.",
                chargeId);

            if (transaction is not null)
            {
                await transaction.RollbackAsync(cancellationToken);
            }

            return await ReloadCancelResultAsync(sellerUserId, chargeId, rotateAttemptIfCancelled: true, cancellationToken);
        }
        catch (DbUpdateException exception) when (IsUniqueViolation(exception))
        {
            // O webhook processou o mesmo cancelamento primeiro: o estado já está aplicado.
            if (transaction is not null)
            {
                await transaction.RollbackAsync(cancellationToken);
            }

            return await ReloadCancelResultAsync(sellerUserId, chargeId, rotateAttemptIfCancelled: true, cancellationToken);
        }

        return await ReloadCancelResultAsync(sellerUserId, chargeId, rotateAttemptIfCancelled: false, cancellationToken);
    }

    private static VerifySubscriptionChargeResultDto BuildVerifyResult(
        SellerSubscriptionCharge charge,
        bool gatewayChecked,
        string? notice,
        bool unverifiable = false)
        => new()
        {
            Response = new VerifySubscriptionChargeResponseDto
            {
                Charge = SubscriptionChargeMapping.ToDto(charge, DateTime.UtcNow),
                GatewayChecked = gatewayChecked,
                PaymentConfirmed = charge.Status == SellerSubscriptionChargeStatus.Paid,
                Unverifiable = unverifiable,
                Notice = notice
            }
        };

    /// <summary>
    /// Mensagem do estado persistido depois da consulta. É informativa (nunca erro de formulário):
    /// "ainda pendente" e "não encontrado" são desfechos normais de "verificar agora".
    /// </summary>
    private static string? BuildVerifyNotice(SellerSubscriptionCharge charge)
        => charge.Status switch
        {
            SellerSubscriptionChargeStatus.Paid => "Pagamento confirmado. Sua assinatura está em dia.",
            SellerSubscriptionChargeStatus.Pending => "O Mercado Pago ainda está processando este pagamento. A tela é atualizada sozinha assim que ele for aprovado.",
            SellerSubscriptionChargeStatus.Failed => "O Mercado Pago não aprovou este pagamento. Você pode tentar pagar novamente.",
            SellerSubscriptionChargeStatus.AwaitingGateway => "O Mercado Pago não encontrou um pagamento em andamento para esta cobrança.",
            _ => null
        };

    private static CancelSubscriptionChargePixResultDto BuildCancelResult(
        SellerSubscriptionCharge charge,
        bool gatewayChecked,
        string? notice)
        => new()
        {
            Response = new CancelSubscriptionChargePixResponseDto
            {
                Charge = SubscriptionChargeMapping.ToDto(charge, DateTime.UtcNow),
                GatewayChecked = gatewayChecked,
                Cancelled = gatewayChecked && charge.Status == SellerSubscriptionChargeStatus.AwaitingGateway,
                PaymentConfirmed = charge.Status == SellerSubscriptionChargeStatus.Paid,
                Notice = notice
            }
        };

    private static CancelSubscriptionChargePixResultDto ConflictCancelResult(string reason)
        => new()
        {
            Conflict = true,
            ConflictReason = reason
        };

    /// <summary>
    /// Mensagem do estado persistido depois do cancelamento. É informativa (nunca erro de
    /// formulário): "PIX já pago" e "cancelamento ainda em processamento" são desfechos normais.
    /// </summary>
    private static string? BuildCancelNotice(SellerSubscriptionCharge charge)
        => charge.Status switch
        {
            SellerSubscriptionChargeStatus.Paid => "O PIX já havia sido pago. Sua assinatura está em dia.",
            SellerSubscriptionChargeStatus.AwaitingGateway => "PIX cancelado. Você já pode pagar com cartão.",
            SellerSubscriptionChargeStatus.Pending => "O Mercado Pago ainda está processando o cancelamento. A tela é atualizada sozinha; aguarde alguns instantes antes de tentar novamente.",
            SellerSubscriptionChargeStatus.Failed => "O pagamento anterior não está mais em andamento; você já pode pagar com cartão.",
            _ => null
        };

    /// <summary>
    /// Estado persistido da cobrança em uma leitura sem tracking, para saber se um cancelamento
    /// que o reconciliador não aplicou já foi processado por outra execução (webhook).
    /// </summary>
    private async Task<SellerSubscriptionChargeStatus?> LoadPersistedStatusAsync(
        Guid chargeId,
        CancellationToken cancellationToken)
        => await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .Where(x => x.Id == chargeId)
            .Select(x => (SellerSubscriptionChargeStatus?)x.Status)
            .SingleOrDefaultAsync(cancellationToken);

    /// <summary>
    /// Descarta o estado em memória e devolve a cobrança como está no banco depois de uma corrida
    /// perdida. Como a gravação desta requisição foi descartada, a marca da tentativa pôde ficar
    /// para trás; quando o estado persistido é <c>AwaitingGateway</c> ela é girada aqui, em uma
    /// gravação própria e best-effort, para que o cartão não reaproveite a chave do PIX cancelado.
    /// </summary>
    private async Task<CancelSubscriptionChargePixResultDto> ReloadCancelResultAsync(
        Guid sellerUserId,
        Guid chargeId,
        bool rotateAttemptIfCancelled,
        CancellationToken cancellationToken)
    {
        _dbContext.ChangeTracker.Clear();

        var persisted = await FindOwnedChargeAsync(sellerUserId, chargeId, tracking: true, cancellationToken);
        if (persisted is null)
        {
            return new CancelSubscriptionChargePixResultDto { NotFound = true };
        }

        if (rotateAttemptIfCancelled && persisted.Status == SellerSubscriptionChargeStatus.AwaitingGateway)
        {
            persisted.LastPaymentAttemptAtUtc = AdvancePaymentAttempt(persisted.LastPaymentAttemptAtUtc, DateTime.UtcNow);
            persisted.MarkAsUpdated();

            try
            {
                await _efUnitOfWork.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException exception)
            {
                // A rotação é uma proteção extra: falhar aqui não invalida o cancelamento já
                // aplicado no gateway nem o estado que será devolvido.
                _logger.LogWarning(
                    exception,
                    "Could not rotate the payment attempt marker of cancelled subscription charge {ChargeId}; the persisted state is still returned.",
                    chargeId);
            }
        }

        return BuildCancelResult(persisted, gatewayChecked: true, notice: BuildCancelNotice(persisted));
    }

    /// <summary>
    /// Aplica o pagamento consultado com uma retentativa para a corrida de concorrência. Ao
    /// contrário do webhook, perder a última tentativa não é erro a ser reenviado: o lojista está
    /// na tela e recebe o estado persistido, que é consistente (o vencedor aplicou a transição).
    /// </summary>
    private async Task ApplyAndSaveAsync(
        Guid chargeId,
        SubscriptionGatewayPayment payment,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await _reconciler.ApplyAsync(chargeId, payment, ipAddress, cancellationToken);

                // O reconciler pode registrar evento/auditoria mesmo quando não aplica a transição
                // (replay, valor divergente), então a persistência acontece nos dois casos.
                await _efUnitOfWork.SaveChangesAsync(cancellationToken);
                return;
            }
            catch (DbUpdateException exception) when (IsUniqueViolation(exception))
            {
                // Webhook, polling ou outra verificação já gravou o mesmo EventKey: o estado
                // aplicado é o do vencedor e a releitura seguinte devolve o resultado real.
                _dbContext.ChangeTracker.Clear();
                return;
            }
            catch (DbUpdateConcurrencyException exception) when (attempt < MaxVerifyApplyAttempts)
            {
                _logger.LogWarning(
                    exception,
                    "Subscription charge {ChargeId} verification hit a concurrency conflict on attempt {Attempt} of {MaxAttempts}; retrying.",
                    chargeId,
                    attempt,
                    MaxVerifyApplyAttempts);

                _dbContext.ChangeTracker.Clear();
            }
            catch (DbUpdateConcurrencyException exception)
            {
                _logger.LogWarning(
                    exception,
                    "Subscription charge {ChargeId} verification kept losing concurrency races; returning the persisted state.",
                    chargeId);

                _dbContext.ChangeTracker.Clear();
                return;
            }
        }
    }

    private async Task<SellerSubscriptionCharge?> FindOwnedChargeAsync(
        Guid sellerUserId,
        Guid chargeId,
        bool tracking,
        CancellationToken cancellationToken)
    {
        var query = tracking
            ? _dbContext.SellerSubscriptionCharges.AsQueryable()
            : _dbContext.SellerSubscriptionCharges.AsNoTracking();

        return await query.SingleOrDefaultAsync(
            x => x.Id == chargeId && x.SellerUserId == sellerUserId,
            cancellationToken);
    }

    private async Task<string?> ResolvePayerEmailAsync(Guid sellerUserId, CancellationToken cancellationToken)
    {
        var user = await _dbContext.Users
            .AsNoTracking()
            .Where(x => x.Id == sellerUserId)
            .Select(x => new { x.Email, x.UserName })
            .SingleOrDefaultAsync(cancellationToken);

        var email = user?.Email ?? user?.UserName;
        return string.IsNullOrWhiteSpace(email) ? null : email;
    }

    /// <summary>
    /// Valida o bloco de sandbox antes de qualquer chamada. Sem isso o adapter quebraria no meio da
    /// criação e — pior — uma falha silenciosa levaria a cobrança de teste para as credenciais de
    /// produção. Retorna <see langword="null"/> quando o sandbox está completo.
    /// </summary>
    private string? ResolveSandboxConfigurationError()
    {
        var missing = new List<string>();

        if (string.IsNullOrWhiteSpace(_mercadoPagoOptions.SandboxAccessToken))
        {
            missing.Add("MercadoPago:SandboxAccessToken");
        }

        if (string.IsNullOrWhiteSpace(_mercadoPagoOptions.SandboxPublicKey))
        {
            missing.Add("MercadoPago:SandboxPublicKey");
        }

        if (string.IsNullOrWhiteSpace(_mercadoPagoOptions.SandboxPayerEmail))
        {
            missing.Add("MercadoPago:SandboxPayerEmail");
        }

        if (missing.Count == 0)
        {
            return null;
        }

        _logger.LogError(
            "Mercado Pago sandbox mode is enabled but {Missing} is not configured; seller subscription charges are blocked.",
            string.Join(", ", missing));

        return "Pagamento indisponível: configuração de sandbox incompleta.";
    }

    private static long ToAmountInCents(decimal amount)
        => (long)Math.Round(amount * 100m, MidpointRounding.AwayFromZero);

    private static string? NullIfBlank(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static string? ValidateRequest(CreateSubscriptionChargePaymentRequestDto request)
        => request.PaymentMethod switch
        {
            SubscriptionPaymentMethod.Pix => NormalizeCpf(request.PayerCpf) is null
                ? "Informe um CPF válido para pagar com PIX."
                : null,
            SubscriptionPaymentMethod.CreditCard => ValidateCardRequest(request),
            _ => "Forma de pagamento inválida."
        };

    private static string? ValidateCardRequest(CreateSubscriptionChargePaymentRequestDto request)
    {
        if (string.IsNullOrWhiteSpace(request.CardToken))
        {
            return "Token do cartão ausente. Recarregue o formulário de pagamento.";
        }

        if (string.IsNullOrWhiteSpace(request.PaymentMethodId))
        {
            return "Bandeira do cartão não informada pelo formulário de pagamento.";
        }

        if (request.Installments is < 1 or > MaxInstallments)
        {
            return $"Número de parcelas deve estar entre 1 e {MaxInstallments}.";
        }

        return null;
    }

    private static (string PaymentMethodId, string PaymentTypeId, string? PayerCpf) ResolvePaymentMethod(
        CreateSubscriptionChargePaymentRequestDto request)
        => request.PaymentMethod == SubscriptionPaymentMethod.Pix
            ? (PixPaymentMethodId, PixPaymentTypeId, NormalizeCpf(request.PayerCpf))
            : (
                request.PaymentMethodId!,
                string.IsNullOrWhiteSpace(request.PaymentTypeId) ? CreditCardPaymentTypeId : request.PaymentTypeId!,
                null);

    private static string? NormalizeCpf(string? cpf)
    {
        if (string.IsNullOrWhiteSpace(cpf))
        {
            return null;
        }

        var digits = new string(cpf.Where(char.IsDigit).ToArray());
        return digits.Length == 11 ? digits : null;
    }

    /// <summary>
    /// Chave determinística por tentativa: reenviar a mesma requisição reaproveita a chave e o
    /// Mercado Pago devolve a mesma order, mas uma nova tentativa depois de uma recusa gira a
    /// marca e passa a usar outra chave. Gira só quando o gateway afirmou que a tentativa não
    /// valeu — falha de transporte mantém a chave para que a order eventualmente criada seja
    /// deduplicada em vez de cobrada duas vezes.
    /// </summary>
    private static string BuildIdempotencyKey(Guid chargeId, DateTime? stamp)
        => $"sub-charge:{chargeId}:{stamp?.Ticks ?? 0}";

    /// <summary>
    /// Marca da próxima tentativa, sempre posterior a <paramref name="previous"/>: monotônica,
    /// nunca repete a anterior e nunca fica abaixo do relógio (duas recusas no mesmo tick precisam
    /// gerar chaves distintas).
    /// </summary>
    private static DateTime AdvancePaymentAttempt(DateTime? previous, DateTime nowUtc)
    {
        return previous is null || nowUtc > previous ? nowUtc : previous.Value.AddTicks(1);
    }

    /// <summary>
    /// Grava a marca da tentativa recusada para que o próximo POST use outra chave. É
    /// best-effort: uma falha aqui não pode transformar a recusa do gateway em erro 500, e
    /// gravar o marcador é seguro porque uma recusa explícita não criou nenhuma order.
    /// </summary>
    private async Task PersistPaymentAttemptAsync(
        SellerSubscriptionCharge charge,
        DateTime attemptStamp,
        IDbContextTransaction? transaction,
        CancellationToken cancellationToken)
    {
        try
        {
            charge.LastPaymentAttemptAtUtc = attemptStamp;
            charge.MarkAsUpdated();
            await _efUnitOfWork.SaveChangesAsync(cancellationToken);

            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }
        }
        catch (DbUpdateException exception)
        {
            _logger.LogWarning(
                exception,
                "Could not persist the payment attempt marker of subscription charge {ChargeId}; the gateway refusal is still returned.",
                charge.Id);
        }
    }

    /// <summary>
    /// Grava só o ambiente de uma tentativa em que a order pode ter sido criada (falha de transporte
    /// ou resposta ilegível). Não toca em <c>LastPaymentAttemptAtUtc</c>: avançar a marca rotacionaria
    /// a chave de idempotência e poderia criar uma segunda order. Best-effort — uma falha de gravação
    /// aqui não muda a resposta de indisponibilidade.
    /// </summary>
    private async Task PersistSandboxFlagAsync(
        SellerSubscriptionCharge charge,
        IDbContextTransaction? transaction,
        CancellationToken cancellationToken)
    {
        try
        {
            charge.MarkAsUpdated();
            await _efUnitOfWork.SaveChangesAsync(cancellationToken);

            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }
        }
        catch (DbUpdateException exception)
        {
            _logger.LogWarning(
                exception,
                "Could not persist the sandbox flag of subscription charge {ChargeId}; the gateway failure is still returned.",
                charge.Id);
        }
    }

    private static CreateSubscriptionChargePaymentResultDto GatewayErrorResult(bool gatewayUnavailable)
        => new()
        {
            GatewayError = "Não foi possível criar o pagamento no Mercado Pago.",
            GatewayUnavailable = gatewayUnavailable
        };

    private static CreateSubscriptionChargePaymentResultDto GatewayUnavailableResult()
        => new()
        {
            GatewayError = "O Mercado Pago não conseguiu processar o pagamento agora. Tente novamente em instantes.",
            GatewayUnavailable = true
        };

    private static string BuildDescription(SellerSubscriptionCharge charge)
        => $"Assinatura urbeat - {charge.PlanNameSnapshot} ({(charge.BillingPeriod == SubscriptionBillingPeriod.Annual ? "anual" : "mensal")})";

    private static bool IsTransportFailure(HttpRequestException exception)
        => exception.StatusCode is null
           || (int)exception.StatusCode.Value >= 500
           || exception.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden;

    /// <summary>401/403 na leitura de um pagamento não melhora com retentativa.</summary>
    private static bool IsCredentialRefusal(HttpRequestException exception)
        => exception.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden;

    /// <summary>
    /// Só a corrida esperada conta como "outra requisição já aplicou o pagamento": o índice único
    /// de <c>GatewayPaymentId</c>, a <c>IdempotencyKey</c> do ciclo seguinte, o <c>EventKey</c> do
    /// reconciler ou o <c>GatewayChargeId</c> do histórico (webhook aprovando o mesmo pagamento
    /// enquanto esta resposta grava o estado de <c>Pending</c>). Qualquer outra violação de
    /// unicidade é um defeito e precisa subir como erro.
    /// </summary>
    private static bool IsUniqueViolation(DbUpdateException exception)
        => SubscriptionChargeRaceGuard.LostTheRace(exception);

    private static CreateSubscriptionChargePaymentResponseDto BuildResponse(
        SellerSubscriptionCharge charge,
        MercadoPagoOrderPaymentResult gatewayResult)
        => new()
        {
            Charge = SubscriptionChargeMapping.ToDto(charge, DateTime.UtcNow),
            PaymentId = gatewayResult.OrderId,
            Status = gatewayResult.Status,
            StatusDetail = gatewayResult.StatusDetail,
            IsSimulated = gatewayResult.IsSimulated,
            IsSandbox = charge.IsSandbox
        };

    private async Task AcquireLockAsync(string key, CancellationToken cancellationToken)
    {
        if (!_dbContext.Database.IsRelational())
        {
            return;
        }

        await _dbContext.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock(hashtext({key}))",
            cancellationToken);
    }
}
