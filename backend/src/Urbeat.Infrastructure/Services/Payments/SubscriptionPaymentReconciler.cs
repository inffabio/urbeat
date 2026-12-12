using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Subscriptions;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.Infrastructure.Services.Payments;

/// <summary>
/// Reconciliação do pagamento da assinatura com o Mercado Pago. O mesmo fluxo
/// atende a resposta síncrona de <c>POST /v1/orders</c> e o webhook, e a
/// idempotência é garantida por <c>SubscriptionWebhookEvents</c> (EventKey
/// único) mais o índice único de <c>GatewayPaymentId</c>.
/// </summary>
public sealed class SubscriptionPaymentReconciler : ISubscriptionPaymentReconciler
{
    private const string GatewayName = "MercadoPago";
    private const string CurrencyBrl = "BRL";

    private readonly ApplicationDbContext _dbContext;
    private readonly ILogger<SubscriptionPaymentReconciler> _logger;

    public SubscriptionPaymentReconciler(
        ApplicationDbContext dbContext,
        ILogger<SubscriptionPaymentReconciler> logger)
    {
        _dbContext = dbContext;
        _logger = logger;
    }

    public async Task<SubscriptionChargeLookup?> FindChargeIdByGatewayPaymentIdAsync(
        string paymentId,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(paymentId))
        {
            return null;
        }

        return await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .Where(x => x.GatewayPaymentId == paymentId)
            .Select(x => new SubscriptionChargeLookup(x.Id, x.IsSandbox))
            .SingleOrDefaultAsync(cancellationToken);
    }

    public async Task<bool> ApplyAsync(
        Guid chargeId,
        SubscriptionGatewayPayment payment,
        string? ipAddress,
        CancellationToken cancellationToken = default)
    {
        var charge = await _dbContext.SellerSubscriptionCharges
            .SingleOrDefaultAsync(x => x.Id == chargeId, cancellationToken);

        if (charge is null)
        {
            return false;
        }

        return await ApplyCoreAsync(charge, payment, ipAddress, cancellationToken);
    }

    public async Task<bool> TryApplyByExternalReferenceAsync(
        SubscriptionGatewayPayment payment,
        string? ipAddress,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(payment.ExternalReference)
            || !Guid.TryParse(payment.ExternalReference, out var chargeId))
        {
            return false;
        }

        var charge = await _dbContext.SellerSubscriptionCharges
            .SingleOrDefaultAsync(x => x.Id == chargeId, cancellationToken);

        if (charge is null)
        {
            return false;
        }

        // A guarda de pagamento corrente vive em ApplyCoreAsync, então a resposta síncrona do
        // POST, o webhook vinculado e este fallback por external_reference seguem a mesma regra.
        return await ApplyCoreAsync(charge, payment, ipAddress, cancellationToken);
    }

    private async Task<bool> ApplyCoreAsync(
        SellerSubscriptionCharge charge,
        SubscriptionGatewayPayment payment,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        var eventKey = BuildEventKey(payment);

        var alreadyProcessed = await _dbContext.SubscriptionWebhookEvents
            .AsNoTracking()
            .AnyAsync(x => x.EventKey == eventKey, cancellationToken);

        if (alreadyProcessed)
        {
            return false;
        }

        if (payment.IsPaid && !payment.IsSimulated && !AmountMatches(charge, payment))
        {
            // Chave própria: a divergência de valor não pode consumir o EventKey do status
            // legítimo do mesmo pagamento. Sem isso, uma correção posterior (mesmo payment id,
            // status aprovado com o valor certo) cairia como replay e a cobrança nunca seria paga.
            var mismatchKey = $"{eventKey}:amount_mismatch";

            var alreadyReported = await _dbContext.SubscriptionWebhookEvents
                .AsNoTracking()
                .AnyAsync(x => x.EventKey == mismatchKey, cancellationToken);

            if (alreadyReported)
            {
                return false;
            }

            await RecordEventAsync(charge, payment, mismatchKey, "amount_mismatch", cancellationToken);

            await _dbContext.AuditLogs.AddAsync(new AuditLog
            {
                UserId = charge.SellerUserId,
                Event = "SubscriptionPaymentAmountMismatch",
                Entity = nameof(SellerSubscriptionCharge),
                EntityId = charge.Id,
                Description = $"Mercado Pago payment {payment.PaymentId} reported amount " +
                              $"{payment.Amount?.ToString() ?? "unknown"} / currency {payment.CurrencyId ?? "unknown"}; " +
                              $"charge expects {charge.Amount} BRL. Charge not marked as paid.",
                IpAddress = ipAddress
            }, cancellationToken);

            _logger.LogWarning(
                "Subscription payment {PaymentId} amount {Amount} {Currency} does not match charge {ChargeId} amount {ExpectedAmount}.",
                payment.PaymentId,
                payment.Amount,
                payment.CurrencyId,
                charge.Id,
                charge.Amount);

            return false;
        }

        // A cobrança cancelada (ciclo substituído por um upgrade) não volta atrás: o ciclo novo
        // já cobra o plano superior e reabrir esta carga faria o lojista pagar de novo o valor
        // antigo. O evento é consumido e auditado — um pagamento aprovado depois do cancelamento
        // vira conferência de estorno, nunca quitação deste ciclo.
        if (charge.Status == SellerSubscriptionChargeStatus.Cancelled)
        {
            await RecordEventAsync(charge, payment, eventKey, payment.Status, cancellationToken);

            await _dbContext.AuditLogs.AddAsync(new AuditLog
            {
                UserId = charge.SellerUserId,
                Event = "SubscriptionCancelledChargePaymentIgnored",
                Entity = nameof(SellerSubscriptionCharge),
                EntityId = charge.Id,
                Description = $"Mercado Pago payment {payment.PaymentId} reported {payment.Status} for " +
                              $"cancelled charge {charge.Id}; charge left cancelled." +
                              (payment.IsPaid ? " Review for refund." : string.Empty),
                IpAddress = ipAddress
            }, cancellationToken);

            if (payment.IsPaid)
            {
                // Dinheiro aprovado numa cobrança que o upgrade já substituiu não quita este
                // ciclo sem cobrar o plano novo em duplicidade: o operador precisa estornar. Um
                // aviso em log some no tráfego; o erro leva pagamento, cobrança, loja e valor para
                // o estorno ser localizado e tratado como incidente financeiro.
                _logger.LogError(
                    "Mercado Pago payment {PaymentId} approved for cancelled charge {ChargeId} " +
                    "(store {StoreId}, {Amount:0.00} {Currency}); charge left cancelled and the cycle " +
                    "is not settled. Manual refund required.",
                    payment.PaymentId,
                    charge.Id,
                    charge.StoreId,
                    charge.Amount,
                    CurrencyBrl);
            }
            else
            {
                _logger.LogWarning(
                    "Mercado Pago payment {PaymentId} reported {Status} for cancelled charge {ChargeId}; ignored.",
                    payment.PaymentId,
                    payment.Status,
                    charge.Id);
            }

            return false;
        }

        // Uma tentativa anterior só pode falar pela cobrança enquanto for a tentativa corrente.
        // Sem esta guarda, o `rejected`/`cancelled`/reversal atrasado de um pagamento já
        // substituído apagaria o QR e o id da tentativa que o lojista está pagando agora — e, no
        // estorno, chegaria a reverter o ciclo e a apagar a cobrança do próximo período.
        if (IsStalePayment(charge, payment, DateTime.UtcNow))
        {
            if (payment.IsPaid)
            {
                // Um segundo pagamento aprovado é dinheiro recebido: registro para conferência de
                // estorno. Com a cobrança ainda em aberto, ele quita o ciclo logo abaixo; com ela
                // já paga por outro pagamento, o vencedor não é trocado.
                await RecordDuplicatePaymentAsync(charge, payment, cancellationToken);

                if (charge.Status == SellerSubscriptionChargeStatus.Paid)
                {
                    return false;
                }
            }
            else
            {
                _logger.LogWarning(
                    "Late {Status} event for superseded payment {PaymentId} on charge {ChargeId} (current payment {CurrentPaymentId}); ignored.",
                    payment.Status,
                    payment.PaymentId,
                    charge.Id,
                    charge.GatewayPaymentId);

                await RecordSupersededEventAsync(charge, payment, eventKey, ipAddress, cancellationToken);
                return false;
            }
        }

        await RecordEventAsync(charge, payment, eventKey, payment.Status, cancellationToken);

        var applied = payment switch
        {
            _ when payment.IsPaid => await ApplyPaidAsync(charge, payment, ipAddress, cancellationToken),
            _ when payment.IsPending => ApplyPending(charge, payment),
            _ when payment.IsReversal => await ApplyReversalAsync(charge, payment, ipAddress, cancellationToken),
            _ when payment.IsFailed => ApplyFailed(charge, payment),
            _ => false
        };

        if (applied)
        {
            charge.MarkAsUpdated();
        }

        return applied;
    }

    private async Task<bool> ApplyPaidAsync(
        SellerSubscriptionCharge charge,
        SubscriptionGatewayPayment payment,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        var wasPaid = charge.Status == SellerSubscriptionChargeStatus.Paid;

        ApplyGatewayFields(charge, payment);
        charge.Status = SellerSubscriptionChargeStatus.Paid;
        charge.PaidAtUtc ??= payment.PaidAtUtc ?? DateTime.UtcNow;
        // O PIX pago não precisa mais expor QR/copia-e-cola.
        charge.QrCode = null;
        charge.QrCodeBase64 = null;
        charge.TicketUrl = null;

        if (wasPaid)
        {
            return true;
        }

        var periodEndUtc = ResolvePeriodEndUtc(charge);
        var now = DateTime.UtcNow;

        var subscription = await FindSubscriptionAsync(charge, cancellationToken);
        var nextDueDateUtc = ResolveNextDueDateUtc(periodEndUtc, subscription);

        if (subscription is not null)
        {
            subscription.NextBillingDateUtc = nextDueDateUtc;
            subscription.Status = SellerSubscriptionBillingStatus.Active;
            subscription.MarkAsUpdated();
        }

        var status = await _dbContext.SellerSubscriptionStatuses
            .SingleOrDefaultAsync(x => x.SellerUserId == charge.SellerUserId, cancellationToken);

        if (status is null)
        {
            await _dbContext.SellerSubscriptionStatuses.AddAsync(new SellerSubscriptionStatus
            {
                SellerUserId = charge.SellerUserId,
                NextDueDateUtc = nextDueDateUtc,
                BillingStatus = SellerSubscriptionBillingStatus.Active
            }, cancellationToken);
        }
        else
        {
            status.NextDueDateUtc = nextDueDateUtc;
            status.BillingStatus = SellerSubscriptionBillingStatus.Active;
            status.MarkAsUpdated();
        }

        var store = await _dbContext.Stores
            .SingleOrDefaultAsync(x => x.Id == charge.StoreId, cancellationToken);

        if (store is not null && store.IsSubscriptionBlocked)
        {
            // Quitada a cobrança, a loja volta a operar sozinha: o lojista não precisa reabrir à mão
            // depois de pagar. A operação fica liberada e os horários decidem se ela está aberta
            // agora — o bloqueio nunca mexe em IsOpen, então uma pausa sem bloqueio é preservada.
            store.ResumeOperationAfterSubscriptionRegularized();
        }

        await UpsertHistoryAsync(charge, payment, SellerSubscriptionBillingStatus.Active, now, cancellationToken);

        if (subscription is not null)
        {
            await EnsureNextCycleChargeAsync(charge, subscription, periodEndUtc, nextDueDateUtc, cancellationToken);
        }

        await _dbContext.AuditLogs.AddAsync(new AuditLog
        {
            UserId = charge.SellerUserId,
            Event = "SubscriptionPaymentConfirmed",
            Entity = nameof(SellerSubscriptionCharge),
            EntityId = charge.Id,
            Description = $"Subscription charge of {charge.Amount} BRL paid with Mercado Pago payment {payment.PaymentId}. " +
                          $"Next due date {nextDueDateUtc:yyyy-MM-dd} (UTC).",
            IpAddress = ipAddress
        }, cancellationToken);

        return true;
    }

    private static bool ApplyPending(SellerSubscriptionCharge charge, SubscriptionGatewayPayment payment)
    {
        if (charge.Status == SellerSubscriptionChargeStatus.Paid
            && string.Equals(charge.GatewayPaymentId, payment.PaymentId, StringComparison.Ordinal))
        {
            // Evento atrasado de "em análise" do próprio pagamento que já foi aprovado: o
            // pagamento vence a corrida, nunca o contrário.
            return false;
        }

        var isNewPayment = !string.Equals(charge.GatewayPaymentId, payment.PaymentId, StringComparison.Ordinal);

        if (isNewPayment)
        {
            // Uma nova tentativa substitui o QR e a expiração da tentativa anterior.
            charge.QrCode = null;
            charge.QrCodeBase64 = null;
            charge.TicketUrl = null;
            charge.PaymentExpiresAtUtc = null;
        }

        ApplyGatewayFields(charge, payment);
        charge.Status = SellerSubscriptionChargeStatus.Pending;

        charge.QrCode ??= payment.QrCode;
        charge.QrCodeBase64 ??= payment.QrCodeBase64;
        charge.TicketUrl ??= payment.TicketUrl;
        charge.PaymentExpiresAtUtc ??= payment.ExpiresAtUtc;

        return true;
    }

    private static bool ApplyFailed(SellerSubscriptionCharge charge, SubscriptionGatewayPayment payment)
    {
        if (charge.Status == SellerSubscriptionChargeStatus.Paid)
        {
            // Nunca rebaixar uma cobrança paga por um evento atrasado de recusa ou de
            // cancelamento de PIX: o guard vem antes de qualquer mutação.
            return false;
        }

        ApplyGatewayFields(charge, payment);

        var isPix = string.Equals(payment.PaymentTypeId, "bank_transfer", StringComparison.OrdinalIgnoreCase)
            || string.Equals(payment.PaymentMethodId, "pix", StringComparison.OrdinalIgnoreCase);

        if (string.Equals(payment.Status, "cancelled", StringComparison.OrdinalIgnoreCase) && isPix)
        {
            // PIX expirado/cancelado não é falha do lojista: a cobrança volta a aceitar
            // pagamento e continua vencendo pela data persistida.
            charge.Status = SellerSubscriptionChargeStatus.AwaitingGateway;
            charge.GatewayPaymentId = null;
            charge.QrCode = null;
            charge.QrCodeBase64 = null;
            charge.TicketUrl = null;
            charge.PaymentExpiresAtUtc = null;
            return true;
        }

        charge.Status = SellerSubscriptionChargeStatus.Failed;
        charge.QrCode = null;
        charge.QrCodeBase64 = null;
        charge.TicketUrl = null;
        return true;
    }

    private async Task<bool> ApplyReversalAsync(
        SellerSubscriptionCharge charge,
        SubscriptionGatewayPayment payment,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        // Só chega aqui o estorno do pagamento corrente: o evento de uma tentativa substituída
        // é descartado pelo guard de IsStalePayment em ApplyCoreAsync.
        var wasPaid = charge.Status == SellerSubscriptionChargeStatus.Paid;

        ApplyGatewayFields(charge, payment);
        charge.Status = SellerSubscriptionChargeStatus.Failed;
        charge.QrCode = null;
        charge.QrCodeBase64 = null;
        charge.TicketUrl = null;

        await UpsertHistoryAsync(charge, payment, SellerSubscriptionBillingStatus.Overdue, DateTime.UtcNow, cancellationToken);

        if (!wasPaid)
        {
            return true;
        }

        var periodEndUtc = ResolvePeriodEndUtc(charge);
        var now = DateTime.UtcNow;

        var subscription = await FindSubscriptionAsync(charge, cancellationToken);

        if (subscription is not null)
        {
            subscription.NextBillingDateUtc = charge.DueDateUtc;
            subscription.MarkAsUpdated();
        }

        var status = await _dbContext.SellerSubscriptionStatuses
            .SingleOrDefaultAsync(x => x.SellerUserId == charge.SellerUserId, cancellationToken);

        if (status is not null)
        {
            status.NextDueDateUtc = charge.DueDateUtc;
            // O estorno só devolve a assinatura para o atraso depois do fim do dia local de
            // São Paulo: o lojista tem o dia inteiro do vencimento para pagar de novo.
            status.BillingStatus = SaoPauloCalendar.GetLocalDate(charge.DueDateUtc) < SaoPauloCalendar.GetLocalDate(now)
                ? SellerSubscriptionBillingStatus.Overdue
                : SellerSubscriptionBillingStatus.Active;
            status.MarkAsUpdated();
        }

        if (subscription is not null)
        {
            // O ciclo seguinte deixou de existir com o estorno: remove a cobrança em aberto.
            var nextCycleKey = BuildNextCycleKey(subscription.Id, periodEndUtc);
            var nextCycle = await _dbContext.SellerSubscriptionCharges
                .SingleOrDefaultAsync(x => x.IdempotencyKey == nextCycleKey, cancellationToken);

            if (nextCycle is not null
                && nextCycle.Status is SellerSubscriptionChargeStatus.AwaitingGateway or SellerSubscriptionChargeStatus.Cancelled)
            {
                _dbContext.SellerSubscriptionCharges.Remove(nextCycle);
            }
        }

        await _dbContext.AuditLogs.AddAsync(new AuditLog
        {
            UserId = charge.SellerUserId,
            Event = "SubscriptionPaymentReversed",
            Entity = nameof(SellerSubscriptionCharge),
            EntityId = charge.Id,
            Description = $"Mercado Pago payment {payment.PaymentId} was {payment.Status}; charge reverted to due on {charge.DueDateUtc:yyyy-MM-dd} (UTC).",
            IpAddress = ipAddress
        }, cancellationToken);

        return true;
    }

    /// <summary>
    /// Data do próximo ciclo: o fim do período pago, antecipado ou adiado para o dia
    /// de vencimento preferencial quando o lojista escolheu um. A chave de idempotência
    /// continua presa ao fim do período para o estorno achar a mesma linha.
    /// </summary>
    private static DateTime ResolveNextDueDateUtc(DateTime periodEndUtc, SellerSubscription? subscription)
    {
        if (subscription?.PreferredDueDay is not int preferredDueDay)
        {
            return periodEndUtc;
        }

        return SaoPauloCalendar.StartOfDayUtc(
            SubscriptionBillingCalculator.CalculateDueDayLocalDate(
                SaoPauloCalendar.GetLocalDate(periodEndUtc),
                preferredDueDay));
    }

    private async Task EnsureNextCycleChargeAsync(
        SellerSubscriptionCharge paidCharge,
        SellerSubscription subscription,
        DateTime periodEndUtc,
        DateTime nextDueDateUtc,
        CancellationToken cancellationToken)
    {
        var idempotencyKey = BuildNextCycleKey(subscription.Id, periodEndUtc);

        var exists = await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .AnyAsync(x => x.IdempotencyKey == idempotencyKey, cancellationToken);

        if (exists)
        {
            return;
        }

        var billingPeriod = paidCharge.BillingPeriod;

        await _dbContext.SellerSubscriptionCharges.AddAsync(new SellerSubscriptionCharge
        {
            SellerUserId = paidCharge.SellerUserId,
            StoreId = paidCharge.StoreId,
            SubscriptionId = subscription.Id,
            PlanId = subscription.PlanId,
            PlanNameSnapshot = subscription.PlanName,
            Amount = subscription.PlanAmount,
            BillingPeriod = billingPeriod,
            Status = SellerSubscriptionChargeStatus.AwaitingGateway,
            DueDateUtc = nextDueDateUtc,
            BillingPeriodStartUtc = nextDueDateUtc,
            BillingPeriodEndUtc = SubscriptionBillingCalculator.CalculatePeriodEndUtc(nextDueDateUtc, billingPeriod),
            IdempotencyKey = idempotencyKey
        }, cancellationToken);
    }

    private async Task UpsertHistoryAsync(
        SellerSubscriptionCharge charge,
        SubscriptionGatewayPayment payment,
        SellerSubscriptionBillingStatus billingStatus,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        // O mesmo pagamento pode ser tratado duas vezes na mesma unidade de trabalho: a
        // deduplicação de pagamento duplicado registra o histórico e, logo depois, a aprovação
        // desta cobrança reaproveita a mesma linha. A linha recém-adicionada ainda não aparece na
        // consulta, então ela é procurada também no tracker — senão o índice único de
        // GatewayChargeId derrubaria o save.
        var history = await _dbContext.SellerSubscriptionChargeHistories
            .SingleOrDefaultAsync(x => x.GatewayChargeId == payment.PaymentId, cancellationToken)
            ?? _dbContext.SellerSubscriptionChargeHistories.Local
                .FirstOrDefault(x => string.Equals(x.GatewayChargeId, payment.PaymentId, StringComparison.Ordinal));

        if (history is null)
        {
            await _dbContext.SellerSubscriptionChargeHistories.AddAsync(new SellerSubscriptionChargeHistory
            {
                SellerUserId = charge.SellerUserId,
                GatewayChargeId = payment.PaymentId,
                ExternalReference = payment.ExternalReference ?? charge.Id.ToString(),
                GatewayStatus = payment.Status,
                BillingStatus = billingStatus,
                DueDateUtc = charge.DueDateUtc,
                BillingPeriodStartUtc = charge.BillingPeriodStartUtc,
                BillingPeriodEndUtc = charge.BillingPeriodEndUtc,
                PaidAtUtc = charge.PaidAtUtc,
                Amount = payment.Amount ?? charge.Amount,
                RawPayload = payment.RawPayload
            }, cancellationToken);
            return;
        }

        history.GatewayStatus = payment.Status;
        history.BillingStatus = billingStatus;
        history.PaidAtUtc = charge.PaidAtUtc ?? history.PaidAtUtc;
        history.Amount ??= payment.Amount ?? charge.Amount;
        history.RawPayload = payment.RawPayload;
        history.MarkAsUpdated();
    }

    private async Task RecordDuplicatePaymentAsync(
        SellerSubscriptionCharge charge,
        SubscriptionGatewayPayment payment,
        CancellationToken cancellationToken)
    {
        await UpsertHistoryAsync(
            charge,
            payment,
            SellerSubscriptionBillingStatus.Active,
            DateTime.UtcNow,
            cancellationToken);

        await _dbContext.AuditLogs.AddAsync(new AuditLog
        {
            UserId = charge.SellerUserId,
            Event = "SubscriptionDuplicatePaymentDetected",
            Entity = nameof(SellerSubscriptionCharge),
            EntityId = charge.Id,
            Description = $"Mercado Pago payment {payment.PaymentId} ({payment.Status}) points to charge {charge.Id}, " +
                          $"already associated with payment {charge.GatewayPaymentId ?? "(none)"}. Review for refund."
        }, cancellationToken);
    }

    /// <summary>
    /// Evento de uma tentativa anterior que chegou depois da substituição: a cobrança não muda,
    /// mas o EventKey é consumido (a reentrega não reaudita) e a auditoria deixa rastro do
    /// descarte para a operação.
    /// </summary>
    private async Task RecordSupersededEventAsync(
        SellerSubscriptionCharge charge,
        SubscriptionGatewayPayment payment,
        string eventKey,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        await RecordEventAsync(charge, payment, eventKey, payment.Status, cancellationToken);

        await _dbContext.AuditLogs.AddAsync(new AuditLog
        {
            UserId = charge.SellerUserId,
            Event = "SubscriptionSupersededPaymentEventIgnored",
            Entity = nameof(SellerSubscriptionCharge),
            EntityId = charge.Id,
            Description = $"Mercado Pago payment {payment.PaymentId} reported {payment.Status} but charge {charge.Id} " +
                          $"is now on payment {charge.GatewayPaymentId ?? "(none)"}; charge left untouched.",
            IpAddress = ipAddress
        }, cancellationToken);
    }

    private async Task RecordEventAsync(
        SellerSubscriptionCharge charge,
        SubscriptionGatewayPayment payment,
        string eventKey,
        string eventType,
        CancellationToken cancellationToken)
    {
        await _dbContext.SubscriptionWebhookEvents.AddAsync(new SubscriptionWebhookEvent
        {
            EventKey = eventKey,
            EventType = $"mercadopago.payment.{eventType}",
            SellerUserId = charge.SellerUserId,
            ExternalReference = payment.ExternalReference ?? charge.Id.ToString(),
            Payload = payment.RawPayload
        }, cancellationToken);
    }

    private async Task<SellerSubscription?> FindSubscriptionAsync(
        SellerSubscriptionCharge charge,
        CancellationToken cancellationToken)
    {
        if (charge.SubscriptionId is Guid subscriptionId)
        {
            return await _dbContext.SellerSubscriptions
                .SingleOrDefaultAsync(x => x.Id == subscriptionId, cancellationToken);
        }

        return await _dbContext.SellerSubscriptions
            .SingleOrDefaultAsync(x => x.StoreId == charge.StoreId, cancellationToken);
    }

    /// <summary>
    /// O pagamento é de uma tentativa anterior (e por isso não pode falar pela cobrança) quando a
    /// cobrança ainda pode ser decidida pelo pagamento vinculado: paga, ou pendente com um pagamento
    /// que o Mercado Pago ainda pode aprovar. Espelha <see cref="SubscriptionChargeMapping.IsPayable"/>:
    /// se a cobrança aceita uma nova tentativa (recusada, estornada ou PIX expirado), o evento que
    /// chegar assume o posto — senão a nova tentativa criada no gateway seria descartada como atrasada
    /// e o lojista continuaria vendo o QR/recusa do pagamento morto. Com a cobrança sem vínculo
    /// (<see cref="SellerSubscriptionChargeStatus.AwaitingGateway"/> após um PIX cancelado), também
    /// não há tentativa anterior a proteger.
    /// </summary>
    private static bool IsStalePayment(
        SellerSubscriptionCharge charge,
        SubscriptionGatewayPayment payment,
        DateTime nowUtc)
    {
        if (string.IsNullOrWhiteSpace(charge.GatewayPaymentId)
            || string.Equals(charge.GatewayPaymentId, payment.PaymentId, StringComparison.Ordinal))
        {
            return false;
        }

        return charge.Status switch
        {
            SellerSubscriptionChargeStatus.Paid => true,
            // PIX com expiração vencida libera nova tentativa; pagamento sem expiração registrada
            // (cartão em análise) ainda pode ser aprovado e não pode ser substituído.
            SellerSubscriptionChargeStatus.Pending =>
                charge.PaymentExpiresAtUtc is null || charge.PaymentExpiresAtUtc > nowUtc,
            _ => false
        };
    }

    private static void ApplyGatewayFields(SellerSubscriptionCharge charge, SubscriptionGatewayPayment payment)
    {
        charge.Gateway = GatewayName;
        charge.GatewayPaymentId = payment.PaymentId;
        charge.GatewayPaymentMethodId = payment.PaymentMethodId ?? charge.GatewayPaymentMethodId;
        charge.GatewayPaymentTypeId = payment.PaymentTypeId ?? charge.GatewayPaymentTypeId;
        charge.GatewayStatus = payment.Status;
        charge.GatewayStatusDetail = payment.StatusDetail;
        // Nunca desmarca: a marca só sobe para o sandbox quando o pagamento lido veio de lá. Isso
        // conserta a cobrança cuja criação em teste não chegou a ser gravada (falha de transporte)
        // e evita que a verificação seguinte procure o pagamento na produção.
        charge.IsSandbox |= payment.IsSandbox;
    }

    private static bool AmountMatches(SellerSubscriptionCharge charge, SubscriptionGatewayPayment payment)
    {
        var amountMatches = payment.Amount is not null && payment.Amount.Value == charge.Amount;
        var currencyMatches = !string.IsNullOrWhiteSpace(payment.CurrencyId)
            && string.Equals(payment.CurrencyId, CurrencyBrl, StringComparison.OrdinalIgnoreCase);

        return amountMatches && currencyMatches;
    }

    private static DateTime ResolvePeriodEndUtc(SellerSubscriptionCharge charge)
        => charge.BillingPeriodEndUtc > charge.DueDateUtc
            ? charge.BillingPeriodEndUtc
            : SubscriptionBillingCalculator.CalculatePeriodEndUtc(charge.DueDateUtc, charge.BillingPeriod);

    private static string BuildNextCycleKey(Guid subscriptionId, DateTime periodEndUtc)
        => $"subscription:{subscriptionId}:cycle:{SaoPauloCalendar.GetLocalDate(periodEndUtc):yyyy-MM-dd}";

    private static string BuildEventKey(SubscriptionGatewayPayment payment)
        => $"mp-sub:{payment.PaymentId}:{payment.Status}:{payment.StatusDetail}";
}
