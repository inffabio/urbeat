using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Moq;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;
using Urbeat.Infrastructure.Services.Payments;
using Xunit;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// Despacho do webhook do Mercado Pago para a cobrança de assinatura: o mesmo endpoint atende
/// pedido e mensalidade, então o caminho de assinatura precisa reconciliar sem tocar em
/// <c>Payments</c>/<c>Orders</c> e sem quebrar o fluxo de pedido quando o pagamento não é de
/// assinatura.
/// </summary>
public sealed class SubscriptionPaymentWebhookDispatchTests : IDisposable
{
    private readonly ApplicationDbContext _db;
    private readonly Mock<IMercadoPagoCheckoutAdapter> _adapterMock;
    private readonly PaymentWebhookService _sut;

    public SubscriptionPaymentWebhookDispatchTests()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-subscription-webhook-{Guid.NewGuid():N}")
            .Options;
        _db = new ApplicationDbContext(options);
        _adapterMock = new Mock<IMercadoPagoCheckoutAdapter>();
        _sut = new PaymentWebhookService(
            _db,
            new EfUnitOfWork(_db),
            _adapterMock.Object,
            Mock.Of<INotificationService>(),
            Mock.Of<IOutboxWriter>(),
            new SubscriptionPaymentReconciler(_db, Mock.Of<ILogger<SubscriptionPaymentReconciler>>()),
            Mock.Of<ILogger<PaymentWebhookService>>());
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task ApprovedSubscriptionWebhook_ShouldMarkChargePaid_AndAdvanceNextCycle()
    {
        var charge = await SeedPendingChargeAsync();
        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.PaidAtUtc.Should().NotBeNull();

        var subscription = await _db.SellerSubscriptions.AsNoTracking().SingleAsync();
        subscription.NextBillingDateUtc.Should().Be(charge.BillingPeriodEndUtc);
        subscription.Status.Should().Be(SellerSubscriptionBillingStatus.Active);

        var nextCycle = await _db.SellerSubscriptionCharges.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id != charge.Id);
        nextCycle.Should().NotBeNull();
        nextCycle!.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
        nextCycle.DueDateUtc.Should().Be(charge.BillingPeriodEndUtc);

        (await _db.SubscriptionWebhookEvents.CountAsync(x => x.EventKey.StartsWith("mp-sub:"))).Should().Be(1);
        (await _db.Payments.CountAsync()).Should().Be(0);
        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionPaymentConfirmed")).Should().Be(1);
    }

    [Fact]
    public async Task ReplayedSubscriptionWebhook_ShouldBeIgnored_WithoutDuplicatingHistory()
    {
        var charge = await SeedPendingChargeAsync();
        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount);

        (await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null)).Processed.Should().BeTrue();
        var replay = await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null);

        replay.Ignored.Should().BeTrue();
        (await _db.SubscriptionWebhookEvents.CountAsync()).Should().Be(1);
        (await _db.SellerSubscriptionChargeHistories.CountAsync(
            x => x.GatewayChargeId == charge.GatewayPaymentId)).Should().Be(1);
    }

    [Fact]
    public async Task ApprovedSubscriptionWebhook_ShouldNotMarkPaid_WhenAmountDiffers()
    {
        var charge = await SeedPendingChargeAsync();
        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount - 1m);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null);

        result.Ignored.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionPaymentAmountMismatch")).Should().Be(1);
    }

    [Fact]
    public async Task WebhookForUnlinkedCharge_ShouldReconcileByExternalReference()
    {
        var charge = await SeedPendingChargeAsync(linkGatewayPayment: false);
        SetupAdapter("mp-payment-unknown", "approved", amount: charge.Amount, externalReference: charge.Id.ToString());

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("mp-payment-unknown"), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.GatewayPaymentId.Should().Be("mp-payment-unknown");
    }

    [Fact]
    public async Task WebhookForOrderPayment_ShouldKeepTheOrderFlowUntouched()
    {
        _adapterMock
            .Setup(x => x.GetPaymentDetailsAsync("txn-order", It.IsAny<Guid?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoPaymentDetails
            {
                TransactionId = "txn-order",
                Status = "approved",
                Amount = 35m,
                CurrencyId = "BRL",
                RawPayload = "{}"
            });

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-order"), null);

        result.PaymentNotFound.Should().BeTrue();
        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(0);
        (await _db.SubscriptionWebhookEvents.CountAsync()).Should().Be(0);
        (await _db.PaymentWebhookEvents.CountAsync(x => x.EventKey.StartsWith("txn-order"))).Should().Be(1);
    }

    [Fact]
    public async Task LatePendingWebhook_ShouldNotDowngradeAChargeAlreadyPaid()
    {
        var charge = await SeedPendingChargeAsync();
        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount);
        (await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null)).Processed.Should().BeTrue();

        // O `in_process` do mesmo pagamento chega depois da aprovação: o pago vence.
        SetupAdapter(charge.GatewayPaymentId!, "in_process", amount: charge.Amount);
        var late = await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null);

        late.Ignored.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.PaidAtUtc.Should().NotBeNull();
    }

    [Fact]
    public async Task CancelledPixWebhook_ShouldNotDowngradeAChargeAlreadyPaid()
    {
        var charge = await SeedPendingChargeAsync();
        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount);
        (await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null)).Processed.Should().BeTrue();

        SetupAdapter(charge.GatewayPaymentId!, "cancelled", amount: charge.Amount);
        var late = await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null);

        late.Ignored.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.GatewayPaymentId.Should().Be(charge.GatewayPaymentId);
    }

    [Fact]
    public async Task CancelledPixWebhook_ShouldReturnChargeToAwaitingGateway_WhenNotPaid()
    {
        var charge = await SeedPendingChargeAsync();

        SetupAdapter(charge.GatewayPaymentId!, "cancelled", amount: charge.Amount);
        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
        reloaded.GatewayPaymentId.Should().BeNull();
        reloaded.QrCode.Should().BeNull();
    }

    /// <summary>
    /// Uma tentativa anterior (outro pagamento, já substituído) não pode falar pela cobrança: o
    /// `rejected` atrasado não apaga o QR nem o id do PIX que o lojista está pagando agora.
    /// </summary>
    [Fact]
    public async Task SupersededPaymentRejection_ShouldLeaveTheCurrentPaymentUntouched()
    {
        var charge = await SeedPendingChargeAsync();
        charge.QrCode = "00020126580014BR.GOV.BCB.PIX-atual";
        await _db.SaveChangesAsync();

        // O external_reference aponta para a carga, mas o id já foi substituído pelo PIX atual.
        SetupAdapter("mp-payment-old", "rejected", amount: charge.Amount, externalReference: charge.Id.ToString());

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("mp-payment-old"), null);

        result.Ignored.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        reloaded.GatewayPaymentId.Should().Be("mp-payment-1");
        reloaded.QrCode.Should().Be("00020126580014BR.GOV.BCB.PIX-atual");

        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionSupersededPaymentEventIgnored")).Should().Be(1);
        // O evento consome o EventKey: a reentrega é um replay silencioso, sem nova auditoria.
        (await _db.SubscriptionWebhookEvents.CountAsync(x => x.EventKey.StartsWith("mp-sub:"))).Should().Be(1);

        (await _sut.ProcessMercadoPagoWebhookAsync(Payload("mp-payment-old"), null)).Ignored.Should().BeTrue();
        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionSupersededPaymentEventIgnored")).Should().Be(1);
    }

    /// <summary>
    /// O estorno de um pagamento substituído não pode reverter o ciclo nem apagar a cobrança do
    /// próximo período: só o estorno do pagamento corrente chega ao <c>ApplyReversalAsync</c>.
    /// </summary>
    [Fact]
    public async Task SupersededPaymentReversal_ShouldNotRevertThePaidCycle()
    {
        var charge = await SeedPendingChargeAsync();
        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount);
        (await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null)).Processed.Should().BeTrue();

        var nextBillingBefore = (await _db.SellerSubscriptions.AsNoTracking().SingleAsync()).NextBillingDateUtc;

        SetupAdapter("mp-payment-old", "refunded", amount: charge.Amount, externalReference: charge.Id.ToString());
        var reversal = await _sut.ProcessMercadoPagoWebhookAsync(Payload("mp-payment-old"), null);

        reversal.Ignored.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.GatewayPaymentId.Should().Be("mp-payment-1");

        (await _db.SellerSubscriptionCharges.CountAsync(x => x.Id != charge.Id)).Should().Be(1);
        (await _db.SellerSubscriptions.AsNoTracking().SingleAsync()).NextBillingDateUtc.Should().Be(nextBillingBefore);
        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionPaymentReversed")).Should().Be(0);
    }

    /// <summary>
    /// Dois pagamentos aprovados para o mesmo ciclo são dinheiro recebido: a cobrança em aberto é
    /// quitada pelo pagamento atual e a duplicata fica auditada para conferência de estorno.
    /// </summary>
    [Fact]
    public async Task SupersededApprovedPayment_ShouldStillPayAnOpenCharge()
    {
        var charge = await SeedPendingChargeAsync();
        SetupAdapter("mp-payment-new", "approved", amount: charge.Amount, externalReference: charge.Id.ToString());

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("mp-payment-new"), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.GatewayPaymentId.Should().Be("mp-payment-new");
        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionDuplicatePaymentDetected")).Should().Be(1);
    }

    /// <summary>
    /// PIX expirado é pagável (<see cref="SubscriptionChargeMapping.IsPayable"/>), então a nova
    /// tentativa criada pelo lojista precisa assumir a cobrança: se o guard a tratasse como evento
    /// atrasado do pagamento anterior, o QR recém-gerado nunca seria persistido.
    /// </summary>
    [Fact]
    public async Task NewPixAfterExpiredPending_ShouldTakeOverTheCharge()
    {
        var charge = await SeedPendingChargeAsync(paymentExpiresAtUtc: DateTime.UtcNow.AddMinutes(-5));

        SetupAdapter(
            "mp-payment-new-pix",
            "pending",
            amount: charge.Amount,
            externalReference: charge.Id.ToString(),
            qrCode: "00020126580014BR.GOV.BCB.PIX-novo");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("mp-payment-new-pix"), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        reloaded.GatewayPaymentId.Should().Be("mp-payment-new-pix");
        reloaded.QrCode.Should().Be("00020126580014BR.GOV.BCB.PIX-novo");
        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionSupersededPaymentEventIgnored")).Should().Be(0);
    }

    /// <summary>
    /// Cartão recusado também é pagável e a tela orienta pagar com PIX: o PIX novo assume a
    /// cobrança em vez de ser descartado como evento de uma tentativa anterior.
    /// </summary>
    [Fact]
    public async Task NewPixAfterCardDecline_ShouldTakeOverTheCharge()
    {
        var charge = await SeedPendingChargeAsync(
            status: SellerSubscriptionChargeStatus.Failed,
            paymentMethodId: "credit_card",
            paymentTypeId: "credit_card");

        SetupAdapter(
            "mp-payment-new-pix",
            "pending",
            amount: charge.Amount,
            externalReference: charge.Id.ToString(),
            qrCode: "00020126580014BR.GOV.BCB.PIX-novo");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("mp-payment-new-pix"), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        reloaded.GatewayPaymentId.Should().Be("mp-payment-new-pix");
        reloaded.GatewayPaymentMethodId.Should().Be("pix");
        reloaded.QrCode.Should().Be("00020126580014BR.GOV.BCB.PIX-novo");
    }

    /// <summary>
    /// O estorno devolve a cobrança a <c>Failed</c> mantendo o id do pagamento estornado. O novo
    /// pagamento do mesmo ciclo não pode ser confundido com um evento atrasado desse id.
    /// </summary>
    [Fact]
    public async Task NewPaymentAfterRefund_ShouldTakeOverTheCharge()
    {
        var charge = await SeedPendingChargeAsync();
        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount);
        (await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null)).Processed.Should().BeTrue();

        SetupAdapter(charge.GatewayPaymentId!, "refunded", amount: charge.Amount);
        (await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null)).Processed.Should().BeTrue();

        var refunded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        refunded.Status.Should().Be(SellerSubscriptionChargeStatus.Failed);
        refunded.GatewayPaymentId.Should().Be(charge.GatewayPaymentId);

        SetupAdapter(
            "mp-payment-new-pix",
            "pending",
            amount: charge.Amount,
            externalReference: charge.Id.ToString(),
            qrCode: "00020126580014BR.GOV.BCB.PIX-novo");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("mp-payment-new-pix"), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        reloaded.GatewayPaymentId.Should().Be("mp-payment-new-pix");
        reloaded.QrCode.Should().Be("00020126580014BR.GOV.BCB.PIX-novo");
    }

    [Fact]
    public async Task SignedDataId_ShouldWinOverTheIdInTheBody()
    {
        var charge = await SeedPendingChargeAsync(linkGatewayPayment: false);
        SetupAdapter("mp-signed", "approved", amount: charge.Amount, externalReference: charge.Id.ToString());

        // Corpo aponta para outro pagamento; a query assinada é a fonte da verdade.
        var result = await _sut.ProcessMercadoPagoWebhookAsync(
            Payload("mp-body"),
            ipAddress: null,
            notificationDataId: "mp-signed");

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.GatewayPaymentId.Should().Be("mp-signed");

        _adapterMock.Verify(
            x => x.GetPaymentDetailsAsync("mp-body", It.IsAny<Guid?>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    /// <summary>
    /// O estorno de um pagamento cujo vencimento cai no dia local de hoje não pode devolver a
    /// assinatura para o atraso: o lojista ainda tem o resto do dia para pagar de novo.
    /// </summary>
    [Fact]
    public async Task ReversalOnTheLocalDueDay_ShouldKeepTheSubscriptionActive()
    {
        var todayLocalStartUtc = SaoPauloCalendar.StartOfDayUtc(SaoPauloCalendar.GetLocalDate(DateTime.UtcNow));
        var charge = await SeedPendingChargeAsync(dueDateUtc: todayLocalStartUtc);

        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount);
        (await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null)).Processed.Should().BeTrue();

        SetupAdapter(charge.GatewayPaymentId!, "refunded", amount: charge.Amount);
        (await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null)).Processed.Should().BeTrue();

        var status = await _db.SellerSubscriptionStatuses.AsNoTracking().SingleAsync();
        status.BillingStatus.Should().Be(
            SellerSubscriptionBillingStatus.Active,
            "o vencimento é hoje no dia local de São Paulo; o atraso só começa depois do fim do dia");
        status.NextDueDateUtc.Should().Be(todayLocalStartUtc);
    }

    /// <summary>Depois do fim do dia local do vencimento o estorno devolve a assinatura ao atraso.</summary>
    [Fact]
    public async Task ReversalAfterTheLocalDueDay_ShouldReturnTheSubscriptionToOverdue()
    {
        var yesterdayLocalStartUtc = SaoPauloCalendar.StartOfDayUtc(
            SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(-1));
        var charge = await SeedPendingChargeAsync(dueDateUtc: yesterdayLocalStartUtc);

        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount);
        (await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null)).Processed.Should().BeTrue();

        SetupAdapter(charge.GatewayPaymentId!, "refunded", amount: charge.Amount);
        (await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null)).Processed.Should().BeTrue();

        var status = await _db.SellerSubscriptionStatuses.AsNoTracking().SingleAsync();
        status.BillingStatus.Should().Be(SellerSubscriptionBillingStatus.Overdue);
    }

    private void SetupAdapter(
        string paymentId,
        string status,
        decimal? amount = null,
        string? externalReference = null,
        string? qrCode = null)
    {
        _adapterMock
            .Setup(x => x.GetPaymentDetailsAsync(paymentId, It.IsAny<Guid?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoPaymentDetails
            {
                TransactionId = paymentId,
                Status = status,
                StatusDetail = "accredited",
                Amount = amount,
                CurrencyId = amount is null ? null : "BRL",
                PaymentMethodId = "pix",
                PaymentTypeId = "bank_transfer",
                QrCode = qrCode,
                ExternalReference = externalReference,
                DateApprovedUtc = status == "approved" ? DateTime.UtcNow : null,
                RawPayload = "{}"
            });
    }

    private async Task<SellerSubscriptionCharge> SeedPendingChargeAsync(
        bool linkGatewayPayment = true,
        SellerSubscriptionChargeStatus status = SellerSubscriptionChargeStatus.Pending,
        DateTime? paymentExpiresAtUtc = null,
        string paymentMethodId = "pix",
        string paymentTypeId = "bank_transfer",
        DateTime? dueDateUtc = null)
    {
        var sellerUserId = Guid.NewGuid();
        var due = dueDateUtc
            ?? SaoPauloCalendar.StartOfDayUtc(SaoPauloCalendar.GetLocalDate(DateTime.UtcNow)).AddDays(-1);
        var periodEndUtc = SubscriptionBillingCalculator.CalculatePeriodEndUtc(
            due,
            SubscriptionBillingPeriod.Monthly);

        var subscription = new SellerSubscription
        {
            StoreId = Guid.NewGuid(),
            SellerUserId = sellerUserId,
            PlanName = "Plano Teste",
            PlanAmount = 49.90m,
            PlanLevelSnapshot = 0,
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            Status = SellerSubscriptionBillingStatus.Overdue,
            StartDateUtc = due.AddMonths(-1),
            NextBillingDateUtc = periodEndUtc
        };

        var charge = new SellerSubscriptionCharge
        {
            SellerUserId = sellerUserId,
            StoreId = subscription.StoreId,
            SubscriptionId = subscription.Id,
            PlanNameSnapshot = subscription.PlanName,
            Amount = subscription.PlanAmount,
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            Status = status,
            DueDateUtc = due,
            BillingPeriodStartUtc = due,
            BillingPeriodEndUtc = periodEndUtc,
            IdempotencyKey = $"test-cycle-{Guid.NewGuid():N}",
            Gateway = linkGatewayPayment ? "MercadoPago" : null,
            GatewayPaymentId = linkGatewayPayment ? "mp-payment-1" : null,
            GatewayPaymentMethodId = paymentMethodId,
            GatewayPaymentTypeId = paymentTypeId,
            GatewayStatus = "pending",
            PaymentExpiresAtUtc = paymentExpiresAtUtc
        };

        _db.SellerSubscriptions.Add(subscription);
        _db.SellerSubscriptionCharges.Add(charge);
        _db.SellerSubscriptionStatuses.Add(new SellerSubscriptionStatus
        {
            SellerUserId = sellerUserId,
            NextDueDateUtc = due,
            BillingStatus = SellerSubscriptionBillingStatus.Active
        });
        await _db.SaveChangesAsync();

        return charge;
    }

    private static string Payload(string transactionId)
        => $"{{\"type\":\"payment\",\"data\":{{\"id\":\"{transactionId}\"}}}}";
}
