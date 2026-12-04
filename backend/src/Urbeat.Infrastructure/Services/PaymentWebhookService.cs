using System.Net;
using Microsoft.Extensions.Options;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Outbox;
using Urbeat.Application.Subscriptions;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Payments;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Urbeat.Infrastructure.Services;

public sealed class PaymentWebhookService : IPaymentWebhookService
{
    /// <summary>
    /// Tentativas de aplicar o pagamento da assinatura antes de devolver 5xx para o Mercado Pago
    /// reenviar a notificação.
    /// </summary>
    private const int MaxApplyAttempts = 2;

    private readonly ApplicationDbContext _dbContext;
    private readonly IEfUnitOfWork _efUnitOfWork;
    private readonly IMercadoPagoCheckoutAdapter _mercadoPagoCheckoutAdapter;
    private readonly INotificationService _notificationService;
    private readonly IOutboxWriter _outboxWriter;
    private readonly ISubscriptionPaymentReconciler _subscriptionPaymentReconciler;
    private readonly MercadoPagoOptions _mercadoPagoOptions;
    private readonly ILogger<PaymentWebhookService> _logger;

    public PaymentWebhookService(
        ApplicationDbContext dbContext,
        IEfUnitOfWork efUnitOfWork,
        IMercadoPagoCheckoutAdapter mercadoPagoCheckoutAdapter,
        INotificationService notificationService,
        IOutboxWriter outboxWriter,
        ISubscriptionPaymentReconciler subscriptionPaymentReconciler,
        IOptions<MercadoPagoOptions> mercadoPagoOptions,
        ILogger<PaymentWebhookService> logger)
    {
        _dbContext = dbContext;
        _efUnitOfWork = efUnitOfWork;
        _mercadoPagoCheckoutAdapter = mercadoPagoCheckoutAdapter;
        _notificationService = notificationService;
        _outboxWriter = outboxWriter;
        _subscriptionPaymentReconciler = subscriptionPaymentReconciler;
        _mercadoPagoOptions = mercadoPagoOptions.Value;
        _logger = logger;
    }

    public async Task<ProcessWebhookResultDto> ProcessMercadoPagoWebhookAsync(
        string rawPayload,
        string? ipAddress,
        string? notificationDataId = null,
        CancellationToken cancellationToken = default)
    {
        var payloadTransactionId = MercadoPagoWebhookPayloadParser.TryGetTransactionId(rawPayload);

        // O id assinado (query `data.id`) é a fonte da verdade: processar o id do corpo permitiria
        // usar uma entrega legítima para acionar outro pagamento. O corpo continua aceito como
        // fallback quando a query não trouxe id (notificações de tópico).
        var transactionId = string.IsNullOrWhiteSpace(notificationDataId)
            ? payloadTransactionId
            : notificationDataId.Trim();

        if (string.IsNullOrWhiteSpace(transactionId))
        {
            return new ProcessWebhookResultDto { Ignored = true };
        }

        if (!string.IsNullOrWhiteSpace(notificationDataId)
            && !string.IsNullOrWhiteSpace(payloadTransactionId)
            && !string.Equals(transactionId, payloadTransactionId, StringComparison.Ordinal))
        {
            _logger.LogWarning(
                "Mercado Pago webhook body id {BodyId} differs from the signed query id {QueryId}; the signed id is used.",
                payloadTransactionId,
                transactionId);
        }

        // Pagamentos de assinatura não têm Order/Payment: a cobrança é a fonte da verdade. Quando
        // o pagamento já está vinculado a uma cobrança, reconcilia e encerra antes de qualquer
        // leitura do caminho de pedido. O ambiente gravado na cobrança decide a credencial da
        // releitura: um id de teste não existe no ambiente de produção.
        var subscriptionCharge = await _subscriptionPaymentReconciler
            .FindChargeIdByGatewayPaymentIdAsync(transactionId, cancellationToken);

        if (subscriptionCharge is not null)
        {
            return await ProcessSubscriptionPaymentAsync(
                subscriptionCharge.ChargeId,
                subscriptionCharge.IsSandbox,
                transactionId,
                rawPayload,
                ipAddress,
                cancellationToken);
        }

        var payment = await _dbContext.Payments
            .SingleOrDefaultAsync(x => x.Gateway == PaymentGateway.MercadoPago && x.GatewayTransactionId == transactionId, cancellationToken);

        if (payment is null)
        {
            // Nenhum pedido conhece este id. Pode ser uma cobrança de assinatura criada pela Orders
            // API cujo GatewayPaymentId não chegou a ser gravado, ou um id que não pertence a nada.
            // O formato do id decide qual endpoint ler: a Orders API usa ids alfanuméricos (`ORD...`)
            // e a API legada de payments usa ids numéricos. Consultar o endpoint errado devolveria
            // erro e transformaria a entrega em retentativa infinita.
            return await ProcessUnlinkedNotificationAsync(transactionId, rawPayload, ipAddress, cancellationToken);
        }

        var storeId = await _dbContext.Orders
            .AsNoTracking()
            .Where(x => x.Id == payment.OrderId)
            .Select(x => (Guid?)x.StoreId)
            .SingleOrDefaultAsync(cancellationToken);

        // Pagamento de pedido criado pela API legada de payments: o id é lido no mesmo lugar.
        var gatewayDetails = await _mercadoPagoCheckoutAdapter.GetPaymentDetailsAsync(
            transactionId,
            storeId,
            useSandbox: false,
            cancellationToken);

        var mappedPaymentStatus = MapPaymentStatus(gatewayDetails.Status);
        var eventKey = $"{gatewayDetails.TransactionId}:{mappedPaymentStatus}";

        var alreadyProcessed = await _dbContext.PaymentWebhookEvents
            .AsNoTracking()
            .AnyAsync(x => x.Gateway == PaymentGateway.MercadoPago && x.EventKey == eventKey, cancellationToken);

        if (alreadyProcessed)
        {
            return new ProcessWebhookResultDto { Ignored = true };
        }

        try
        {
            return await ProcessWebhookCoreAsync(
                rawPayload,
                ipAddress,
                payment,
                gatewayDetails,
                mappedPaymentStatus,
                eventKey,
                cancellationToken);
        }
        catch (DbUpdateException exception) when (IsDuplicatePaymentWebhookEvent(exception))
        {
            // A concurrent webhook persisted the same (Gateway, EventKey) first. The unique
            // constraint is the real guard; treat the losing request as an idempotent duplicate
            // instead of failing.
            return new ProcessWebhookResultDto { Ignored = true };
        }
    }

    /// <summary>
    /// Notificação sem pagamento de pedido associado. Para ids numéricos a leitura segue na API
    /// legada de payments (a criação antiga do checkout) e o <c>external_reference</c> pode
    /// identificar a cobrança de assinatura; para ids da Orders API a própria order é lida.
    /// </summary>
    private async Task<ProcessWebhookResultDto> ProcessUnlinkedNotificationAsync(
        string transactionId,
        string rawPayload,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        if (!MercadoPagoPaymentMapping.LooksLikeLegacyPaymentId(transactionId))
        {
            return await ProcessUnlinkedOrderAsync(transactionId, rawPayload, ipAddress, cancellationToken);
        }

        var gatewayDetails = await TryGetLegacyPaymentDetailsAsync(
            transactionId,
            storeId: null,
            useSandbox: false,
            rawPayload,
            ipAddress,
            cancellationToken);

        if (gatewayDetails is null)
        {
            return new ProcessWebhookResultDto { PaymentNotFound = true };
        }

        // Resposta da criação da cobrança que se perdeu antes de gravar GatewayPaymentId: o
        // external_reference do pagamento é o id da cobrança e identifica o dono.
        var subscriptionResult = await TryProcessSubscriptionPaymentByExternalReferenceAsync(
            gatewayDetails,
            ipAddress,
            cancellationToken);

        if (subscriptionResult is not null)
        {
            return subscriptionResult;
        }

        var mappedPaymentStatus = MapPaymentStatus(gatewayDetails.Status);
        var eventKey = $"{gatewayDetails.TransactionId}:{mappedPaymentStatus}";

        var alreadyProcessed = await _dbContext.PaymentWebhookEvents
            .AsNoTracking()
            .AnyAsync(x => x.Gateway == PaymentGateway.MercadoPago && x.EventKey == eventKey, cancellationToken);

        if (alreadyProcessed)
        {
            return new ProcessWebhookResultDto { Ignored = true };
        }

        try
        {
            return await ProcessWebhookCoreAsync(
                rawPayload,
                ipAddress,
                payment: null,
                gatewayDetails,
                mappedPaymentStatus,
                eventKey,
                cancellationToken);
        }
        catch (DbUpdateException exception) when (IsDuplicatePaymentWebhookEvent(exception))
        {
            return new ProcessWebhookResultDto { Ignored = true };
        }
    }

    /// <summary>
    /// Notificação de uma order da Orders API. Se o <c>external_reference</c> aponta para uma
    /// cobrança de assinatura, reconcilia; caso contrário registra o evento e encerra com sucesso —
    /// devolver erro faria o Mercado Pago reenviar para sempre um id que nunca vai casar.
    /// </summary>
    private async Task<ProcessWebhookResultDto> ProcessUnlinkedOrderAsync(
        string orderId,
        string rawPayload,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        // A order de sandbox cujo GatewayPaymentId não chegou a ser gravado (resposta perdida) só
        // é encontrável pelo external_reference do próprio pagamento de teste, então o sandbox é
        // lido primeiro. Cada ambiente devolve 404 para o id do outro; 401/403/5xx continuam
        // propagando porque a entrega pode ser reenviada.
        //
        // A leitura de teste exige o token de teste e o adapter se recusa a usar o de produção
        // quando ele falta. Como isso é leitura (não cria cobrança), a configuração incompleta só
        // pula a tentativa: um 500 aqui faria o Mercado Pago reenviar para sempre a mesma entrega.
        var isSandbox = _mercadoPagoOptions.SandboxEnabled
            && !string.IsNullOrWhiteSpace(_mercadoPagoOptions.SandboxAccessToken);
        var orderDetails = isSandbox
            ? await TryGetOrderDetailsAsync(orderId, useSandbox: true, cancellationToken)
            : null;

        if (orderDetails is null)
        {
            isSandbox = false;
            orderDetails = await TryGetOrderDetailsAsync(orderId, useSandbox: false, cancellationToken);
        }

        if (orderDetails is null)
        {
            // Id alfanumérico que não é uma order em nenhum ambiente: nada para reconciliar. O
            // Mercado Pago devolve 404 para id inexistente.
            _logger.LogWarning(
                "Mercado Pago webhook id {TransactionId} is not a known order; ignoring the delivery.",
                orderId);
        }

        if (orderDetails is not null)
        {
            var chargeId = await ResolveSubscriptionChargeIdAsync(
                orderDetails.ExternalReference,
                cancellationToken);

            if (chargeId is not null)
            {
                return await ApplySubscriptionPaymentAsync(
                    chargeId.Value,
                    orderId,
                    MercadoPagoPaymentMapping.ToSubscriptionGatewayPayment(orderDetails, isSandbox),
                    ipAddress,
                    cancellationToken);
            }
        }

        var mappedPaymentStatus = orderDetails is null
            ? PaymentStatus.Pending
            : MapPaymentStatus(orderDetails.Status);
        var eventKey = $"{orderId}:{mappedPaymentStatus}";

        var alreadyProcessed = await _dbContext.PaymentWebhookEvents
            .AsNoTracking()
            .AnyAsync(x => x.Gateway == PaymentGateway.MercadoPago && x.EventKey == eventKey, cancellationToken);

        if (alreadyProcessed)
        {
            return new ProcessWebhookResultDto { Ignored = true };
        }

        await _dbContext.PaymentWebhookEvents.AddAsync(new PaymentWebhookEvent
        {
            Gateway = PaymentGateway.MercadoPago,
            EventKey = eventKey,
            GatewayTransactionId = orderId,
            Payload = rawPayload
        }, cancellationToken);

        await _dbContext.AuditLogs.AddAsync(new AuditLog
        {
            Event = "MercadoPagoWebhookPaymentNotFound",
            Entity = nameof(Payment),
            Description = $"No order payment or subscription charge matches Mercado Pago order {orderId}.",
            IpAddress = ipAddress
        }, cancellationToken);

        await _efUnitOfWork.SaveChangesAsync(cancellationToken);

        return new ProcessWebhookResultDto { PaymentNotFound = true };
    }

    /// <summary>
    /// Lê uma order em um ambiente específico. O 404 significa "id desconhecido aqui" e é o que
    /// permite tentar o outro ambiente; qualquer outra falha propaga, porque a entrega pode ser
    /// reenviada.
    /// </summary>
    private async Task<MercadoPagoOrderDetails?> TryGetOrderDetailsAsync(
        string orderId,
        bool useSandbox,
        CancellationToken cancellationToken)
    {
        try
        {
            return await _mercadoPagoCheckoutAdapter.GetOrderDetailsAsync(
                orderId,
                useSandbox,
                cancellationToken);
        }
        catch (HttpRequestException exception) when (exception.StatusCode is HttpStatusCode.NotFound)
        {
            return null;
        }
    }

    /// <summary>
    /// Reconcilia um pagamento já vinculado a uma cobrança de assinatura. O estado vem sempre do
    /// gateway, nunca do corpo da notificação, e a idempotência fica em
    /// <c>SubscriptionWebhookEvents</c>. Cargas de assinatura usam o token de plataforma, por isso
    /// o adapter é chamado sem <c>storeId</c>.
    /// </summary>
    private async Task<ProcessWebhookResultDto> ProcessSubscriptionPaymentAsync(
        Guid chargeId,
        bool isSandbox,
        string paymentId,
        string rawPayload,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        if (MercadoPagoPaymentMapping.LooksLikeLegacyPaymentId(paymentId))
        {
            // Cobrança criada antes da migração para a Orders API: o id gravado veio de
            // `POST /v1/payments`, então só o endpoint legado sabe lê-lo. Esse caminho sempre foi
            // de produção — uma cobrança de sandbox nasce na Orders API e o id dela é alfanumérico.
            var legacyDetails = await TryGetLegacyPaymentDetailsAsync(
                paymentId,
                storeId: null,
                useSandbox: false,
                rawPayload,
                ipAddress,
                cancellationToken);

            if (legacyDetails is null)
            {
                return new ProcessWebhookResultDto { PaymentNotFound = true };
            }

            return await ApplySubscriptionPaymentAsync(
                chargeId,
                paymentId,
                MercadoPagoPaymentMapping.ToSubscriptionGatewayPayment(legacyDetails),
                ipAddress,
                cancellationToken);
        }

        var orderDetails = await _mercadoPagoCheckoutAdapter.GetOrderDetailsAsync(
            paymentId,
            useSandbox: isSandbox,
            cancellationToken);

        return await ApplySubscriptionPaymentAsync(
            chargeId,
            paymentId,
            MercadoPagoPaymentMapping.ToSubscriptionGatewayPayment(orderDetails, isSandbox),
            ipAddress,
            cancellationToken);
    }

    /// <summary>
    /// Reconcilia pelo <c>external_reference</c> quando a cobrança ainda não está vinculada ao
    /// pagamento. Retorna <see langword="null"/> quando o pagamento não pertence a uma cobrança de
    /// assinatura, para que o fluxo siga no caminho de pedido.
    /// </summary>
    private async Task<ProcessWebhookResultDto?> TryProcessSubscriptionPaymentByExternalReferenceAsync(
        MercadoPagoPaymentDetails gatewayDetails,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        var chargeId = await ResolveSubscriptionChargeIdAsync(
            gatewayDetails.ExternalReference,
            cancellationToken);

        if (chargeId is null)
        {
            return null;
        }

        return await ApplySubscriptionPaymentAsync(
            chargeId.Value,
            gatewayDetails.TransactionId,
            MercadoPagoPaymentMapping.ToSubscriptionGatewayPayment(gatewayDetails),
            ipAddress,
            cancellationToken);
    }

    /// <summary>
    /// Resolve o <c>external_reference</c> do gateway para uma cobrança de assinatura existente.
    /// Um valor que não é GUID ou que não corresponde a cobrança nenhuma devolve
    /// <see langword="null"/>: o pagamento não é da assinatura.
    /// </summary>
    private async Task<Guid?> ResolveSubscriptionChargeIdAsync(
        string? externalReference,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(externalReference)
            || !Guid.TryParse(externalReference, out var chargeId))
        {
            return null;
        }

        var exists = await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .AnyAsync(x => x.Id == chargeId, cancellationToken);

        return exists ? chargeId : null;
    }

    /// <summary>
    /// Lê um pagamento pela API legada de payments. A aplicação do Mercado Pago do urbeat está
    /// registrada para a Orders API e o endpoint legado a recusa com 401/403: um id numérico de
    /// <see cref="PaymentGateway.MercadoPago"/> nunca vai ficar legível com estas credenciais, então
    /// a entrega é encerrada com sucesso (auditoria + 200) em vez de 500 — devolver erro faria o
    /// Mercado Pago reenviar a mesma notificação indefinidamente. 404, 5xx e falha de rede
    /// continuam propagando: podem ser transitórios e a entrega deve ser refeita.
    /// </summary>
    private async Task<MercadoPagoPaymentDetails?> TryGetLegacyPaymentDetailsAsync(
        string paymentId,
        Guid? storeId,
        bool useSandbox,
        string rawPayload,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        try
        {
            return await _mercadoPagoCheckoutAdapter.GetPaymentDetailsAsync(
                paymentId,
                storeId,
                useSandbox,
                cancellationToken);
        }
        catch (HttpRequestException exception) when (IsCredentialRefusal(exception))
        {
            _logger.LogError(
                exception,
                "Mercado Pago refused the legacy payment lookup for {PaymentId} ({StatusCode}); the delivery is terminal.",
                paymentId,
                exception.StatusCode);

            await RecordUnreadableDeliveryAsync(paymentId, rawPayload, ipAddress, cancellationToken);
            return null;
        }
    }

    private static bool IsCredentialRefusal(HttpRequestException exception)
        => exception.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden;

    /// <summary>
    /// Registra uma entrega que nunca poderá ser lida, de forma idempotente: o Mercado Pago pode
    /// repetir a notificação e a auditoria não pode crescer a cada repetição.
    /// </summary>
    private async Task RecordUnreadableDeliveryAsync(
        string transactionId,
        string rawPayload,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        var eventKey = $"{transactionId}:unreadable";

        var alreadyProcessed = await _dbContext.PaymentWebhookEvents
            .AsNoTracking()
            .AnyAsync(x => x.Gateway == PaymentGateway.MercadoPago && x.EventKey == eventKey, cancellationToken);

        if (alreadyProcessed)
        {
            return;
        }

        await _dbContext.PaymentWebhookEvents.AddAsync(new PaymentWebhookEvent
        {
            Gateway = PaymentGateway.MercadoPago,
            EventKey = eventKey,
            GatewayTransactionId = transactionId,
            Payload = rawPayload
        }, cancellationToken);

        await _dbContext.AuditLogs.AddAsync(new AuditLog
        {
            Event = "MercadoPagoWebhookPaymentUnreadable",
            Entity = nameof(Payment),
            Description = $"Mercado Pago refused to expose legacy payment {transactionId} to this application; the notification is terminal.",
            IpAddress = ipAddress
        }, cancellationToken);

        try
        {
            await _efUnitOfWork.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (IsDuplicatePaymentWebhookEvent(exception))
        {
            // Outra entrega concorrente registrou o mesmo id; a auditoria já existe.
        }
    }

    /// <summary>
    /// Aplica o pagamento da assinatura com uma retentativa para a corrida de concorrência. Se a
    /// segunda tentativa também perder, a entrega falha (500) de propósito: responder 200 faria o
    /// Mercado Pago descartar o evento, e não existe job que reconsulte a cobrança — a confirmação
    /// se perderia para sempre e o lojista pagaria de novo. Com 5xx o gateway reenvia.
    /// </summary>
    private async Task<ProcessWebhookResultDto> ApplySubscriptionPaymentAsync(
        Guid chargeId,
        string? gatewayPaymentId,
        SubscriptionGatewayPayment payment,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                var applied = await _subscriptionPaymentReconciler.ApplyAsync(
                    chargeId,
                    payment,
                    ipAddress,
                    cancellationToken);

                // O reconciler pode registrar evento/auditoria mesmo quando não aplica a transição
                // (replay, valor divergente, pagamento duplicado), então a persistência acontece nos
                // dois casos.
                await _efUnitOfWork.SaveChangesAsync(cancellationToken);

                return new ProcessWebhookResultDto
                {
                    Processed = applied,
                    Ignored = !applied
                };
            }
            catch (DbUpdateException exception) when (SubscriptionChargeRaceGuard.LostTheRace(exception))
            {
                // Webhook concorrente já gravou o mesmo EventKey: o estado aplicado é o que venceu.
                _dbContext.ChangeTracker.Clear();
                return new ProcessWebhookResultDto { Ignored = true };
            }
            catch (DbUpdateConcurrencyException exception) when (attempt < MaxApplyAttempts)
            {
                // Outra execução (webhook irmão ou resposta síncrona) alterou a cobrança entre a
                // leitura e o save. O tracker é limpo e a retentativa relê o estado atual, que é o
                // vencedor. Sem isso, responder 200 perderia a confirmação do pagamento.
                _logger.LogWarning(
                    exception,
                    "Subscription payment webhook for charge {ChargeId} hit a concurrency conflict on attempt {Attempt} of {MaxAttempts}; retrying.",
                    chargeId,
                    attempt,
                    MaxApplyAttempts);

                _dbContext.ChangeTracker.Clear();
            }
            catch (DbUpdateConcurrencyException exception)
            {
                // Perder todas as tentativas não pode virar 200: o Mercado Pago encerraria a
                // entrega e não existe job que reconsulte esta cobrança, então o pagamento ficaria
                // Pending e o PIX vencido liberaria outra cobrança. Derruba a entrega para o
                // gateway reenviar a notificação.
                _logger.LogError(
                    exception,
                    "Subscription payment webhook for charge {ChargeId} kept losing concurrency races after {Attempts} attempts; failing the delivery so Mercado Pago retries payment {PaymentId}.",
                    chargeId,
                    MaxApplyAttempts,
                    gatewayPaymentId);

                _dbContext.ChangeTracker.Clear();
                throw;
            }
        }
    }

    private async Task<ProcessWebhookResultDto> ProcessWebhookCoreAsync(
        string rawPayload,
        string? ipAddress,
        Payment? payment,
        MercadoPagoPaymentDetails gatewayDetails,
        PaymentStatus mappedPaymentStatus,
        string eventKey,
        CancellationToken cancellationToken)
    {
        await _dbContext.PaymentWebhookEvents.AddAsync(new PaymentWebhookEvent
        {
            Gateway = PaymentGateway.MercadoPago,
            EventKey = eventKey,
            GatewayTransactionId = gatewayDetails.TransactionId,
            Payload = rawPayload
        }, cancellationToken);

        if (payment is null)
        {
            await _dbContext.AuditLogs.AddAsync(new AuditLog
            {
                Event = "MercadoPagoWebhookPaymentNotFound",
                Entity = nameof(Payment),
                Description = $"Payment not found for transaction {gatewayDetails.TransactionId}.",
                IpAddress = ipAddress
            }, cancellationToken);

            await _efUnitOfWork.SaveChangesAsync(cancellationToken);
            return new ProcessWebhookResultDto { PaymentNotFound = true };
        }

        var previousPaymentStatus = payment.Status;
        var canTransition = CanTransition(previousPaymentStatus, mappedPaymentStatus);
        var isCurrentAttempt = string.Equals(payment.GatewayTransactionId, gatewayDetails.TransactionId, StringComparison.Ordinal);

        var order = await _dbContext.Orders.SingleOrDefaultAsync(x => x.Id == payment.OrderId, cancellationToken);
        var orderAllowsPaid = mappedPaymentStatus != PaymentStatus.Paid
            || (order is not null && CanMarkPaid(order.Status));

        // The persisted order total is authoritative. A paid webhook is only accepted when the real
        // gateway reports the same amount and a BRL currency. Missing amount/currency is treated as a
        // mismatch so an external payload that omits the financial data can never mark a payment as
        // paid. Only the explicitly simulated local fake/mock gateway (IsSimulated, set in code by
        // the adapter and never read from the external payload) may omit them.
        var authoritativeTotal = order?.Total ?? payment.Amount;
        var amountMatches = gatewayDetails.Amount is not null
            && gatewayDetails.Amount.Value == authoritativeTotal;
        var currencyMatches = !string.IsNullOrWhiteSpace(gatewayDetails.CurrencyId)
            && string.Equals(gatewayDetails.CurrencyId, "BRL", StringComparison.OrdinalIgnoreCase);
        var gatewayAmountAllowsPaid = mappedPaymentStatus != PaymentStatus.Paid
            || gatewayDetails.IsSimulated
            || (amountMatches && currencyMatches);

        var statusChanged = previousPaymentStatus != mappedPaymentStatus
            && canTransition
            && isCurrentAttempt
            && orderAllowsPaid
            && gatewayAmountAllowsPaid;

        if (statusChanged)
        {
            payment.Status = mappedPaymentStatus;
            payment.RawPayload = gatewayDetails.RawPayload;
            payment.ConcurrencyStamp = Guid.CreateVersion7();
            payment.MarkAsUpdated();

            await _dbContext.PaymentStatusHistories.AddAsync(new PaymentStatusHistory
            {
                PaymentId = payment.Id,
                PreviousStatus = previousPaymentStatus,
                NewStatus = mappedPaymentStatus,
                Source = "Webhook",
                Notes = "Payment status changed from Mercado Pago webhook.",
                RawPayload = gatewayDetails.RawPayload
            }, cancellationToken);

            if (order is not null)
            {
                var storeOwnerUserId = await _dbContext.Stores
                    .AsNoTracking()
                    .Where(x => x.Id == order.StoreId)
                    .Select(x => x.OwnerUserId)
                    .SingleOrDefaultAsync(cancellationToken);

                var targetOrderStatus = MapOrderStatus(order.Status, mappedPaymentStatus);
                if (targetOrderStatus.HasValue && targetOrderStatus.Value != order.Status)
                {
                    var previous = order.Status;
                    order.Status = targetOrderStatus.Value;
                    order.StatusVersion += 1;
                    order.MarkAsUpdated();

                    await _dbContext.OrderStatusHistories.AddAsync(new OrderStatusHistory
                    {
                        OrderId = order.Id,
                        PreviousStatus = previous,
                        NewStatus = targetOrderStatus.Value,
                        ChangedByUserId = order.CustomerUserId,
                        Notes = "Order status updated from Mercado Pago webhook."
                    }, cancellationToken);

                    if (targetOrderStatus.Value == OrderStatus.Received && storeOwnerUserId != Guid.Empty)
                    {
                        await _notificationService.NotifySellerNewOrderAsync(
                            storeOwnerUserId,
                            order.Id,
                            $"Novo pedido {order.Code} confirmado com pagamento online.",
                            cancellationToken);
                    }

                    await _notificationService.NotifyCustomerOrderStatusChangedAsync(
                        order.CustomerUserId,
                        order.Id,
                        targetOrderStatus.Value,
                        $"Seu pedido {order.Code} foi atualizado para {targetOrderStatus.Value}.",
                        cancellationToken);

                    await _outboxWriter.EnqueueAsync(
                        OutboxEventTypes.OrderStatusChanged,
                        order.Id,
                        new OrderStatusChangedEvent
                        {
                            OrderId = order.Id,
                            StoreId = order.StoreId,
                            CustomerUserId = order.CustomerUserId,
                            SellerUserId = storeOwnerUserId,
                            Code = order.Code,
                            PreviousStatus = previous,
                            NewStatus = targetOrderStatus.Value,
                            ChangedAtUtc = DateTime.UtcNow,
                            Source = "Webhook",
                            Sequence = order.StatusVersion
                        },
                        DateTime.UtcNow,
                        sequence: order.StatusVersion,
                        aggregateType: nameof(Order),
                        cancellationToken);
                }
            }
        }

        await _dbContext.AuditLogs.AddAsync(new AuditLog
        {
            UserId = order?.CustomerUserId,
            Event = statusChanged
                ? "MercadoPagoWebhookProcessed"
                : !gatewayAmountAllowsPaid
                    ? "MercadoPagoWebhookAmountMismatch"
                    : "MercadoPagoWebhookTerminalStateProtected",
            Entity = nameof(Payment),
            EntityId = payment.Id,
            Description = statusChanged
                ? $"Webhook processed with status {mappedPaymentStatus} for transaction {gatewayDetails.TransactionId} (attempt {payment.Attempt})."
                : DescribeIgnoredWebhook(previousPaymentStatus, mappedPaymentStatus, canTransition, isCurrentAttempt, order?.Status, gatewayAmountAllowsPaid, gatewayDetails.Amount, authoritativeTotal, gatewayDetails.CurrencyId),
            IpAddress = ipAddress
        }, cancellationToken);

        try
        {
            await _efUnitOfWork.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            // Two webhooks with different statuses raced on the same payment. The winning request
            // already committed the transition and its history; this losing write must not overwrite
            // it. Re-read the committed state, record only the idempotency event key, and report the
            // webhook as ignored so the state machine and history stay consistent.
            return await ReconcileConcurrentWebhookAsync(
                rawPayload,
                ipAddress,
                payment,
                gatewayDetails,
                mappedPaymentStatus,
                eventKey,
                cancellationToken);
        }

        return new ProcessWebhookResultDto
        {
            Processed = true
        };
    }

    private async Task<ProcessWebhookResultDto> ReconcileConcurrentWebhookAsync(
        string rawPayload,
        string? ipAddress,
        Payment payment,
        MercadoPagoPaymentDetails gatewayDetails,
        PaymentStatus mappedPaymentStatus,
        string eventKey,
        CancellationToken cancellationToken)
    {
        // Discard the stale tracked entities so the committed state can be re-read instead of
        // retrying the losing write.
        foreach (var entry in _dbContext.ChangeTracker.Entries().ToList())
        {
            entry.State = EntityState.Detached;
        }

        var currentPayment = await _dbContext.Payments
            .AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == payment.Id, cancellationToken);

        await _dbContext.PaymentWebhookEvents.AddAsync(new PaymentWebhookEvent
        {
            Gateway = PaymentGateway.MercadoPago,
            EventKey = eventKey,
            GatewayTransactionId = gatewayDetails.TransactionId,
            Payload = rawPayload
        }, cancellationToken);

        await _dbContext.AuditLogs.AddAsync(new AuditLog
        {
            Event = "MercadoPagoWebhookConcurrentConflict",
            Entity = nameof(Payment),
            EntityId = payment.Id,
            Description = $"Webhook for transaction {gatewayDetails.TransactionId} lost a concurrent transition " +
                          $"to {mappedPaymentStatus}; payment is now {currentPayment?.Status}.",
            IpAddress = ipAddress
        }, cancellationToken);

        try
        {
            await _efUnitOfWork.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (IsDuplicatePaymentWebhookEvent(exception))
        {
            // Another request already recorded this event key; still an idempotent conflict.
        }

        return new ProcessWebhookResultDto { Ignored = true };
    }

    private static bool IsDuplicatePaymentWebhookEvent(DbUpdateException exception)
    {
        // PostgreSQL raises SQLSTATE 23505 when a racing request persists the same
        // (Gateway, EventKey). Only the PaymentWebhookEvents constraint maps to an idempotent
        // duplicate; any other DbUpdateException is left to propagate.
        return exception.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation
        } pg && pg.MessageText.Contains("PaymentWebhookEvents", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// Defines the allowed payment status transitions as an explicit allow-list. Only a pending
    /// payment may advance (to Paid, Failed or Cancelled) and only a paid payment may later be
    /// refunded. Any other transition — including a late "approved" that would resurrect a failed,
    /// cancelled or refunded payment — is ignored so the payment and its order cannot diverge.
    /// </summary>
    private static bool CanTransition(PaymentStatus current, PaymentStatus incoming)
    {
        return (current, incoming) switch
        {
            (PaymentStatus.Pending, PaymentStatus.Paid) => true,
            (PaymentStatus.Pending, PaymentStatus.Failed) => true,
            (PaymentStatus.Pending, PaymentStatus.Cancelled) => true,
            (PaymentStatus.Paid, PaymentStatus.Refunded) => true,
            _ => false
        };
    }

    /// <summary>
    /// A late "approved" webhook must not mark a payment as Paid once the order has already been
    /// cancelled or delivered, since doing so would leave the payment and order inconsistent.
    /// </summary>
    private static bool CanMarkPaid(OrderStatus orderStatus)
    {
        return orderStatus is not OrderStatus.Cancelled and not OrderStatus.Delivered;
    }

    private static string DescribeIgnoredWebhook(
        PaymentStatus previous,
        PaymentStatus incoming,
        bool canTransition,
        bool isCurrentAttempt,
        OrderStatus? orderStatus,
        bool gatewayAmountAllowsPaid,
        decimal? gatewayAmount,
        decimal authoritativeTotal,
        string? gatewayCurrency)
    {
        if (!isCurrentAttempt)
        {
            return $"Webhook ignored: gateway transaction does not match the payment's current attempt (payment {previous}, incoming {incoming}).";
        }

        if (!canTransition)
        {
            return $"Webhook ignored: transition {previous} -> {incoming} is not allowed.";
        }

        if (!gatewayAmountAllowsPaid)
        {
            return $"Webhook ignored: gateway reported amount {gatewayAmount?.ToString() ?? "unknown"} / currency {gatewayCurrency ?? "unknown"} which does not match the persisted order total {authoritativeTotal}.";
        }

        return $"Webhook ignored: order status {orderStatus} cannot receive a paid payment from a late {incoming} webhook.";
    }

    private static PaymentStatus MapPaymentStatus(string externalStatus)
    {
        return externalStatus.Trim().ToLowerInvariant() switch
        {
            "approved" => PaymentStatus.Paid,
            "rejected" => PaymentStatus.Failed,
            "cancelled" => PaymentStatus.Cancelled,
            "refunded" => PaymentStatus.Refunded,
            _ => PaymentStatus.Pending
        };
    }

    private static OrderStatus? MapOrderStatus(OrderStatus current, PaymentStatus paymentStatus)
    {
        if (current != OrderStatus.PendingPayment)
        {
            return null;
        }

        // A failed or cancelled payment must leave the order in PendingPayment so the customer can
        // safely retry payment. Only a paid payment advances the order to Received; terminal order
        // states (Cancelled/Delivered) are guarded separately by CanMarkPaid.
        return paymentStatus switch
        {
            PaymentStatus.Paid => OrderStatus.Received,
            _ => null
        };
    }
}
