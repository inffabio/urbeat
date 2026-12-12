using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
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
        _sut = CreateService(Mock.Of<ILogger<SubscriptionPaymentReconciler>>());
    }

    private PaymentWebhookService CreateService(ILogger<SubscriptionPaymentReconciler> reconcilerLogger)
        => new(
            _db,
            new EfUnitOfWork(_db),
            _adapterMock.Object,
            Mock.Of<INotificationService>(),
            Mock.Of<IOutboxWriter>(),
            new SubscriptionPaymentReconciler(_db, reconcilerLogger),
            Options.Create(new MercadoPagoOptions()),
            Mock.Of<ILogger<PaymentWebhookService>>());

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

    /// <summary>
    /// O lojista escolheu um dia de vencimento preferencial: o próximo ciclo precisa cair nesse
    /// dia do mês local, não no fim natural do período pago.
    /// </summary>
    [Fact]
    public async Task ApprovedSubscriptionWebhook_ShouldPlaceTheNextCycleOnThePreferredDueDay()
    {
        var dueLocal = SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(-1);
        var due = SaoPauloCalendar.StartOfDayUtc(dueLocal);
        const int preferredDueDay = 15;
        var charge = await SeedPendingChargeAsync(dueDateUtc: due, preferredDueDay: preferredDueDay);
        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null);

        result.Processed.Should().BeTrue();

        var periodEndLocal = SaoPauloCalendar.GetLocalDate(charge.BillingPeriodEndUtc);
        var expectedCandidate = new DateOnly(periodEndLocal.Year, periodEndLocal.Month, preferredDueDay);
        var expectedLocal = expectedCandidate < periodEndLocal
            ? expectedCandidate.AddMonths(1)
            : expectedCandidate;
        var expectedUtc = SaoPauloCalendar.StartOfDayUtc(expectedLocal);

        var nextCycle = await _db.SellerSubscriptionCharges.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id != charge.Id);
        nextCycle.Should().NotBeNull();
        nextCycle!.DueDateUtc.Should().Be(expectedUtc);
        nextCycle.BillingPeriodStartUtc.Should().Be(expectedUtc);

        var subscription = await _db.SellerSubscriptions.AsNoTracking().SingleAsync();
        subscription.NextBillingDateUtc.Should().Be(expectedUtc);
        (await _db.SellerSubscriptionStatuses.AsNoTracking().SingleAsync()).NextDueDateUtc.Should().Be(expectedUtc);
    }

    /// <summary>
    /// Assinatura em atraso bloqueia a loja e a deixa fora de operação. Quitada a cobrança, a loja
    /// volta a operar sozinha e passa a abrir e fechar pelos próprios horários — o lojista não
    /// precisa clicar em "Retomar operação" depois de pagar.
    /// </summary>
    [Fact]
    public async Task ApprovedSubscriptionWebhook_ShouldReopenTheStore_WithoutTheSellerResumingIt()
    {
        var charge = await SeedPendingChargeAsync(storeIsOpen: false, storeIsBlocked: true);
        SetupAdapter(charge.GatewayPaymentId!, "approved", amount: charge.Amount);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload(charge.GatewayPaymentId!), null);

        result.Processed.Should().BeTrue();

        var store = await _db.Stores.AsNoTracking().SingleAsync(x => x.Id == charge.StoreId);
        store.IsSubscriptionBlocked.Should().BeFalse();
        store.IsOpen.Should().BeTrue(
            "quitada a assinatura a loja volta a operar e os horários decidem se está aberta agora");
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
        SetupAdapter("ORDTST01UNKNOWN", "approved", amount: charge.Amount, externalReference: charge.Id.ToString());

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01UNKNOWN"), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.GatewayPaymentId.Should().Be("ORDTST01UNKNOWN");
    }

    /// <summary>
    /// Pagamento de pedido da API legada (id numérico) não pertence a assinatura nenhuma: o evento
    /// é registrado e a entrega termina em <c>PaymentNotFound</c> sem tocar na cobrança.
    /// </summary>
    [Fact]
    public async Task WebhookForLegacyOrderPayment_ShouldKeepTheOrderFlowUntouched()
    {
        SetupLegacyAdapter("99999999001", "approved", amount: 35m);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("99999999001"), null);

        result.PaymentNotFound.Should().BeTrue();
        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(0);
        (await _db.SubscriptionWebhookEvents.CountAsync()).Should().Be(0);
        (await _db.PaymentWebhookEvents.CountAsync(x => x.EventKey.StartsWith("99999999001"))).Should().Be(1);
    }

    /// <summary>
    /// Um id numérico sem cobrança conhecida é lido na API legada, que recusa as credenciais da
    /// aplicação registrada para a Orders API (401). A entrega é terminal e auditada: devolver erro
    /// faria o Mercado Pago reenviar para sempre uma notificação que nunca vai ficar legível.
    /// </summary>
    [Fact]
    public async Task WebhookForLegacyPaymentRefusedByTheGateway_ShouldBeAcknowledgedAndAudited()
    {
        SetupLegacyAdapterThrowing("99999999002", System.Net.HttpStatusCode.Unauthorized);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("99999999002"), null);

        result.PaymentNotFound.Should().BeTrue();
        (await _db.PaymentWebhookEvents.CountAsync(x => x.EventKey == "99999999002:unreadable")).Should().Be(1);
        (await _db.AuditLogs.CountAsync(x => x.Event == "MercadoPagoWebhookPaymentUnreadable")).Should().Be(1);

        // Reentrega do Mercado Pago: idempotente, sem duplicar o evento nem a auditoria.
        var replay = await _sut.ProcessMercadoPagoWebhookAsync(Payload("99999999002"), null);
        replay.PaymentNotFound.Should().BeTrue();
        (await _db.PaymentWebhookEvents.CountAsync()).Should().Be(1);
        (await _db.AuditLogs.CountAsync(x => x.Event == "MercadoPagoWebhookPaymentUnreadable")).Should().Be(1);
    }

    /// <summary>
    /// Cobrança criada antes da migração para a Orders API: o id gravado é numérico e a leitura
    /// legada é recusada. A cobrança não pode ser alterada por um evento que não foi lido.
    /// </summary>
    [Fact]
    public async Task LegacyLinkedChargeRefusedByTheGateway_ShouldBeAcknowledgedWithoutTouchingTheCharge()
    {
        var charge = await SeedPendingChargeAsync(linkGatewayPayment: false);
        charge.Gateway = "MercadoPago";
        charge.GatewayPaymentId = "12345678";
        await _db.SaveChangesAsync();

        SetupLegacyAdapterThrowing("12345678", System.Net.HttpStatusCode.Forbidden);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("12345678"), null);

        result.PaymentNotFound.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        reloaded.GatewayPaymentId.Should().Be("12345678");
        (await _db.AuditLogs.CountAsync(x => x.Event == "MercadoPagoWebhookPaymentUnreadable")).Should().Be(1);
    }

    /// <summary>
    /// Falha transitória na leitura legada não é terminal: precisa subir para o Mercado Pago
    /// reenviar quando o gateway voltar.
    /// </summary>
    [Fact]
    public async Task WebhookForLegacyPayment_ShouldPropagateTransientGatewayFailure()
    {
        SetupLegacyAdapterThrowing("99999999003", System.Net.HttpStatusCode.InternalServerError);

        var act = () => _sut.ProcessMercadoPagoWebhookAsync(Payload("99999999003"), null);

        await act.Should().ThrowAsync<HttpRequestException>();
        (await _db.PaymentWebhookEvents.CountAsync()).Should().Be(0,
            "um evento não processado não pode ser consumido como se tivesse sido");
    }

    /// <summary>
    /// Order desconhecida da Orders API: a entrega é aceita (200) e auditada. Falhar faria o
    /// Mercado Pago reenviar para sempre um id que nunca vai casar com nada.
    /// </summary>
    [Fact]
    public async Task WebhookForUnknownOrder_ShouldBeRecordedAndAcknowledged()
    {
        SetupAdapter("ORDTST01NOOWNER", "approved", amount: 35m);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01NOOWNER"), null);

        result.PaymentNotFound.Should().BeTrue();
        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(0);
        (await _db.SubscriptionWebhookEvents.CountAsync()).Should().Be(0);
        (await _db.PaymentWebhookEvents.CountAsync(x => x.EventKey.StartsWith("ORDTST01NOOWNER"))).Should().Be(1);
        (await _db.AuditLogs.CountAsync(x => x.Event == "MercadoPagoWebhookPaymentNotFound")).Should().Be(1);
    }

    /// <summary>
    /// Uma order que o gateway não conhece (404) não pode virar retentativa infinita: é registrada
    /// como não encontrada e a entrega é confirmada.
    /// </summary>
    [Fact]
    public async Task WebhookForOrderTheGatewayDoesNotKnow_ShouldBeAcknowledged()
    {
        _adapterMock
            .Setup(x => x.GetOrderDetailsAsync("ORDTST01FANTASMA", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                "Mercado Pago order read failed: NotFound",
                inner: null,
                System.Net.HttpStatusCode.NotFound));

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01FANTASMA"), null);

        result.PaymentNotFound.Should().BeTrue();
        (await _db.PaymentWebhookEvents.CountAsync(x => x.EventKey.StartsWith("ORDTST01FANTASMA"))).Should().Be(1);
    }

    /// <summary>
    /// Erro de credencial/indisponibilidade (<c>401</c>) é diferente de order inexistente: precisa
    /// subir para o Mercado Pago reenviar quando o gateway voltar.
    /// </summary>
    [Fact]
    public async Task WebhookForOrder_ShouldPropagateGatewayUnavailability()
    {
        _adapterMock
            .Setup(x => x.GetOrderDetailsAsync("ORDTST01DOWN", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                "Mercado Pago order read failed: Unauthorized",
                inner: null,
                System.Net.HttpStatusCode.Unauthorized));

        var act = () => _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01DOWN"), null);

        await act.Should().ThrowAsync<HttpRequestException>();
        (await _db.PaymentWebhookEvents.CountAsync()).Should().Be(0,
            "um evento não processado não pode ser consumido como se tivesse sido");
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
        SetupAdapter("ORDTST01OLDPAY", "rejected", amount: charge.Amount, externalReference: charge.Id.ToString());

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01OLDPAY"), null);

        result.Ignored.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        reloaded.GatewayPaymentId.Should().Be("ORDTST01CHARGE");
        reloaded.QrCode.Should().Be("00020126580014BR.GOV.BCB.PIX-atual");

        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionSupersededPaymentEventIgnored")).Should().Be(1);
        // O evento consome o EventKey: a reentrega é um replay silencioso, sem nova auditoria.
        (await _db.SubscriptionWebhookEvents.CountAsync(x => x.EventKey.StartsWith("mp-sub:"))).Should().Be(1);

        (await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01OLDPAY"), null)).Ignored.Should().BeTrue();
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

        SetupAdapter("ORDTST01OLDPAY", "refunded", amount: charge.Amount, externalReference: charge.Id.ToString());
        var reversal = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01OLDPAY"), null);

        reversal.Ignored.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.GatewayPaymentId.Should().Be("ORDTST01CHARGE");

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
        SetupAdapter("ORDTST01NEWPAY", "approved", amount: charge.Amount, externalReference: charge.Id.ToString());

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01NEWPAY"), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.GatewayPaymentId.Should().Be("ORDTST01NEWPAY");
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
            "ORDTST01NEWPIX",
            "pending",
            amount: charge.Amount,
            externalReference: charge.Id.ToString(),
            qrCode: "00020126580014BR.GOV.BCB.PIX-novo");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01NEWPIX"), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        reloaded.GatewayPaymentId.Should().Be("ORDTST01NEWPIX");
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
            "ORDTST01NEWPIX",
            "pending",
            amount: charge.Amount,
            externalReference: charge.Id.ToString(),
            qrCode: "00020126580014BR.GOV.BCB.PIX-novo");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01NEWPIX"), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        reloaded.GatewayPaymentId.Should().Be("ORDTST01NEWPIX");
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
            "ORDTST01NEWPIX",
            "pending",
            amount: charge.Amount,
            externalReference: charge.Id.ToString(),
            qrCode: "00020126580014BR.GOV.BCB.PIX-novo");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01NEWPIX"), null);

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        reloaded.GatewayPaymentId.Should().Be("ORDTST01NEWPIX");
        reloaded.QrCode.Should().Be("00020126580014BR.GOV.BCB.PIX-novo");
    }

    [Fact]
    public async Task SignedDataId_ShouldWinOverTheIdInTheBody()
    {
        var charge = await SeedPendingChargeAsync(linkGatewayPayment: false);
        SetupAdapter("ORDTST01SIGNED", "approved", amount: charge.Amount, externalReference: charge.Id.ToString());

        // Corpo aponta para outro pagamento; a query assinada é a fonte da verdade.
        var result = await _sut.ProcessMercadoPagoWebhookAsync(
            Payload("ORDTST01BODY"),
            ipAddress: null,
            notificationDataId: "ORDTST01SIGNED");

        result.Processed.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        reloaded.GatewayPaymentId.Should().Be("ORDTST01SIGNED");

        _adapterMock.Verify(
            x => x.GetOrderDetailsAsync("ORDTST01BODY", It.IsAny<bool>(), It.IsAny<CancellationToken>()),
            Times.Never);
        _adapterMock.Verify(
            x => x.GetPaymentDetailsAsync(It.IsAny<string>(), It.IsAny<Guid?>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()),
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

    /// <summary>
    /// A cobrança do plano antigo é cancelada no upgrade. Um evento atrasado do pagamento que o
    /// lojista tinha começado antes da troca não pode reabri-la: a loja passaria a ver de novo a
    /// cobrança com o valor antigo, e o ciclo novo já cobra o plano superior.
    /// </summary>
    [Fact]
    public async Task LatePendingWebhook_ShouldNotResurrectACancelledCharge()
    {
        var charge = await SeedPendingChargeAsync(
            status: SellerSubscriptionChargeStatus.Cancelled,
            linkGatewayPayment: false);

        SetupAdapter(
            "ORDTST01LATE",
            "pending",
            amount: charge.Amount,
            externalReference: charge.Id.ToString(),
            qrCode: "00020126580014BR.GOV.BCB.PIX-atrasado");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01LATE"), null);

        result.Ignored.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Cancelled);
        reloaded.GatewayPaymentId.Should().BeNull();
        reloaded.QrCode.Should().BeNull();

        (await _db.SubscriptionWebhookEvents.CountAsync(x => x.EventKey.StartsWith("mp-sub:"))).Should().Be(1);
        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionCancelledChargePaymentIgnored")).Should().Be(1);
    }

    /// <summary>
    /// PIX do plano antigo pago depois do upgrade: o dinheiro entrou, mas a cobrança está
    /// cancelada e o ciclo novo já cobra o valor do plano superior. O evento é auditado para
    /// estorno e a cobrança não é quitada duas vezes.
    /// </summary>
    [Fact]
    public async Task LateApprovedWebhook_ShouldNotPayACancelledCharge()
    {
        var charge = await SeedPendingChargeAsync(
            status: SellerSubscriptionChargeStatus.Cancelled,
            linkGatewayPayment: false);

        SetupAdapter("ORDTST01LATE", "approved", amount: charge.Amount, externalReference: charge.Id.ToString());

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01LATE"), null);

        result.Ignored.Should().BeTrue();

        var reloaded = await _db.SellerSubscriptionCharges.AsNoTracking().SingleAsync(x => x.Id == charge.Id);
        reloaded.Status.Should().Be(SellerSubscriptionChargeStatus.Cancelled);
        reloaded.PaidAtUtc.Should().BeNull();
        reloaded.GatewayPaymentId.Should().BeNull();

        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionCancelledChargePaymentIgnored")).Should().Be(1);
        (await _db.AuditLogs.CountAsync(x => x.Event == "SubscriptionPaymentConfirmed")).Should().Be(0);
        (await _db.SellerSubscriptions.AsNoTracking().SingleAsync()).NextBillingDateUtc
            .Should().Be(charge.BillingPeriodEndUtc, "o ciclo não avança por um pagamento ignorado");
    }

    /// <summary>
    /// Um pagamento aprovado numa cobrança cancelada é dinheiro recebido sem quitação deste ciclo.
    /// Um aviso em log some no meio do tráfego; o operador precisa de um erro com os dados do
    /// estorno (pagamento, cobrança, loja e valor) para tratar o caso como incidente financeiro.
    /// </summary>
    [Fact]
    public async Task LateApprovedWebhook_ShouldLogAnErrorWithRefundDetails()
    {
        var charge = await SeedPendingChargeAsync(
            status: SellerSubscriptionChargeStatus.Cancelled,
            linkGatewayPayment: false);

        SetupAdapter("ORDTST01LATE", "approved", amount: charge.Amount, externalReference: charge.Id.ToString());

        var logger = new CapturingLogger<SubscriptionPaymentReconciler>();
        var sut = CreateService(logger);

        await sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTST01LATE"), null);

        var error = logger.Errors.Should().ContainSingle().Subject;
        error.Should()
            .Contain("ORDTST01LATE")
            .And.Contain(charge.Id.ToString())
            .And.Contain(charge.StoreId.ToString())
            .And.Contain("49.90")
            .And.Contain("refund");
    }

    /// <summary>
    /// Mock do caminho atual da assinatura: o pagamento é uma order da Orders API, com id
    /// alfanumérico, e o adapter lê <c>GET /v1/orders/{id}</c>.
    /// </summary>
    private void SetupAdapter(
        string orderId,
        string status,
        decimal? amount = null,
        string? externalReference = null,
        string? qrCode = null)
    {
        _adapterMock
            .Setup(x => x.GetOrderDetailsAsync(orderId, It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoOrderDetails
            {
                OrderId = orderId,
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

    /// <summary>
    /// Mock do caminho legado: pagamentos criados antes da migração para a Orders API têm id
    /// numérico e continuam sendo lidos em <c>GET /v1/payments/{id}</c>.
    /// </summary>
    private void SetupLegacyAdapter(
        string paymentId,
        string status,
        decimal? amount = null,
        string? externalReference = null)
    {
        _adapterMock
            .Setup(x => x.GetPaymentDetailsAsync(paymentId, It.IsAny<Guid?>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoPaymentDetails
            {
                TransactionId = paymentId,
                Status = status,
                StatusDetail = "accredited",
                Amount = amount,
                CurrencyId = amount is null ? null : "BRL",
                PaymentMethodId = "pix",
                PaymentTypeId = "bank_transfer",
                ExternalReference = externalReference,
                DateApprovedUtc = status == "approved" ? DateTime.UtcNow : null,
                RawPayload = "{}"
            });
    }

    /// <summary>
    /// Leitura legada que falha com o status informado, como o adapter faz quando o gateway
    /// responde erro.
    /// </summary>
    private void SetupLegacyAdapterThrowing(string paymentId, System.Net.HttpStatusCode statusCode)
    {
        _adapterMock
            .Setup(x => x.GetPaymentDetailsAsync(paymentId, It.IsAny<Guid?>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                $"Mercado Pago payment details failed: {statusCode}",
                inner: null,
                statusCode));
    }

    private async Task<SellerSubscriptionCharge> SeedPendingChargeAsync(
        bool linkGatewayPayment = true,
        SellerSubscriptionChargeStatus status = SellerSubscriptionChargeStatus.Pending,
        DateTime? paymentExpiresAtUtc = null,
        string paymentMethodId = "pix",
        string paymentTypeId = "bank_transfer",
        DateTime? dueDateUtc = null,
        bool? storeIsOpen = null,
        bool storeIsBlocked = false,
        int? preferredDueDay = null)
    {
        var sellerUserId = Guid.NewGuid();
        var due = dueDateUtc
            ?? SaoPauloCalendar.StartOfDayUtc(SaoPauloCalendar.GetLocalDate(DateTime.UtcNow)).AddDays(-1);
        var periodEndUtc = SubscriptionBillingCalculator.CalculatePeriodEndUtc(
            due,
            SubscriptionBillingPeriod.Monthly);

        // O Id do Store é gerado no construtor, então o id da loja (quando semeada) vem dela e é o
        // mesmo gravado na assinatura e na cobrança — é por ele que o reconciliador encontra a loja.
        Store? store = null;

        if (storeIsOpen is not null)
        {
            store = new Store
            {
                OwnerUserId = sellerUserId,
                Name = "Loja Teste",
                Slug = $"loja-teste-{Guid.NewGuid():N}",
                IsOpen = storeIsOpen.Value,
                IsSubscriptionBlocked = storeIsBlocked
            };
            _db.Stores.Add(store);
        }

        var storeId = store?.Id ?? Guid.NewGuid();

        var subscription = new SellerSubscription
        {
            StoreId = storeId,
            SellerUserId = sellerUserId,
            PlanName = "Plano Teste",
            PlanAmount = 49.90m,
            PlanLevelSnapshot = 0,
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            Status = SellerSubscriptionBillingStatus.Overdue,
            StartDateUtc = due.AddMonths(-1),
            NextBillingDateUtc = periodEndUtc,
            PreferredDueDay = preferredDueDay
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
            GatewayPaymentId = linkGatewayPayment ? "ORDTST01CHARGE" : null,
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

    private sealed class CapturingLogger<T> : ILogger<T>
    {
        public List<string> Errors { get; } = new();

        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (logLevel == LogLevel.Error)
            {
                Errors.Add(formatter(state, exception));
            }
        }
    }
}
