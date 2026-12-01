using System.Net;
using Microsoft.EntityFrameworkCore;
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
    private const string PixPaymentMethodId = "pix";
    private const string PixPaymentTypeId = "bank_transfer";
    private const string CreditCardPaymentTypeId = "credit_card";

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
            AmountInCents = (long)Math.Round(charge.Amount * 100m, MidpointRounding.AwayFromZero),
            PayerEmail = payerEmail,
            MaxInstallments = MaxInstallments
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

        var idempotencyKey = BuildIdempotencyKey(charge);
        var description = BuildDescription(charge);

        MercadoPagoOrderPaymentResult gatewayResult;
        try
        {
            // `IssuerId` não é encaminhado: a Orders API não o aceita dentro de `payment_method`.
            // A expiração do PIX também não é enviada na criação — o gateway devolve
            // `date_of_expiration` na transação e o adapter assume 24h quando ela não vier, o que
            // mantém a regra de `IsPayable` para uma cobrança `Pending` funcionando.
            gatewayResult = await _mercadoPagoAdapter.CreateOrderPaymentAsync(new MercadoPagoOrderPaymentRequest
            {
                Amount = charge.Amount,
                Description = description,
                ExternalReference = charge.Id.ToString(),
                PayerEmail = payerEmail,
                PayerCpf = payerCpf,
                PaymentMethodId = paymentMethodId,
                PaymentTypeId = paymentTypeId,
                Token = request.CardToken,
                // Parcelas são campo de cartão na Orders API; o PIX não leva o campo.
                Installments = request.PaymentMethod == SubscriptionPaymentMethod.CreditCard
                    ? request.Installments ?? 1
                    : null,
                IdempotencyKey = idempotencyKey
            }, cancellationToken);
        }
        catch (HttpRequestException exception)
        {
            _logger.LogWarning(
                exception,
                "Mercado Pago rejected the subscription charge {ChargeId} payment request ({StatusCode}).",
                charge.Id,
                exception.StatusCode);

            return new CreateSubscriptionChargePaymentResultDto
            {
                GatewayError = "Não foi possível criar o pagamento no Mercado Pago.",
                GatewayUnavailable = IsTransportFailure(exception)
            };
        }
        catch (InvalidOperationException exception)
        {
            // EnsureSimulationAllowed: sem token de plataforma e sem simulação habilitada.
            _logger.LogError(exception, "Mercado Pago is not configured for subscription charges.");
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

        charge.LastPaymentAttemptAtUtc = now;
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
    /// Chave determinística por tentativa: reenviar a mesma requisição reaproveita
    /// a chave e o Mercado Pago devolve o mesmo pagamento, mas uma nova tentativa
    /// depois de uma recusa gera outro pagamento.
    /// </summary>
    private static string BuildIdempotencyKey(SellerSubscriptionCharge charge)
        => $"sub-charge:{charge.Id}:{charge.LastPaymentAttemptAtUtc?.Ticks ?? 0}";

    private static string BuildDescription(SellerSubscriptionCharge charge)
        => $"Assinatura urbeat - {charge.PlanNameSnapshot} ({(charge.BillingPeriod == SubscriptionBillingPeriod.Annual ? "anual" : "mensal")})";

    private static bool IsTransportFailure(HttpRequestException exception)
        => exception.StatusCode is null
           || (int)exception.StatusCode.Value >= 500
           || exception.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden;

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
            IsSimulated = gatewayResult.IsSimulated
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
