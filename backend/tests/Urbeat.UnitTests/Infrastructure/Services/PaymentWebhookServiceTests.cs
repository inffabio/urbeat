using FluentAssertions;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;
using Urbeat.Infrastructure.Services.Payments;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Update;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using Npgsql;

namespace Urbeat.UnitTests.Infrastructure.Services;

public sealed class PaymentWebhookServiceTests : IDisposable
{
    private readonly ApplicationDbContext _db;
    private readonly Mock<IMercadoPagoCheckoutAdapter> _adapterMock;
    private readonly Mock<INotificationService> _notificationMock;
    private readonly PaymentWebhookService _sut;

    public PaymentWebhookServiceTests()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-payment-webhook-{Guid.NewGuid():N}")
            .Options;
        _db = new ApplicationDbContext(options);
        _adapterMock = new Mock<IMercadoPagoCheckoutAdapter>();
        _notificationMock = new Mock<INotificationService>();
        _sut = new PaymentWebhookService(_db, new EfUnitOfWork(_db), _adapterMock.Object, _notificationMock.Object, Mock.Of<IOutboxWriter>(), Mock.Of<ISubscriptionPaymentReconciler>(), Options.Create(new MercadoPagoOptions()), Mock.Of<ILogger<PaymentWebhookService>>());
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task LateRejectedWebhook_ShouldNotRegressPaidPaymentOrOrder()
    {
        var order = await SeedOrderAsync(OrderStatus.Received);
        var payment = await SeedPaymentAsync(order, "txn-paid", PaymentStatus.Paid);
        SetupAdapter("txn-paid", "rejected");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-paid"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Paid);

        (await _db.PaymentStatusHistories.CountAsync(x => x.PaymentId == payment.Id && x.NewStatus == PaymentStatus.Failed)).Should().Be(0);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.Received);
        (await _db.OrderStatusHistories.CountAsync(x => x.OrderId == order.Id && x.NewStatus == OrderStatus.Cancelled)).Should().Be(0);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task LateCancelledWebhook_ShouldNotRegressRefundedPayment()
    {
        var order = await SeedOrderAsync(OrderStatus.Cancelled);
        var payment = await SeedPaymentAsync(order, "txn-refunded", PaymentStatus.Refunded);
        SetupAdapter("txn-refunded", "cancelled");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-refunded"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Refunded);

        (await _db.PaymentStatusHistories.CountAsync(x => x.PaymentId == payment.Id && x.NewStatus == PaymentStatus.Cancelled)).Should().Be(0);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task LateRejectedWebhook_ShouldStillRecordEventKey_ForIdempotency()
    {
        var order = await SeedOrderAsync(OrderStatus.Received);
        await SeedPaymentAsync(order, "txn-late", PaymentStatus.Paid);
        SetupAdapter("txn-late", "rejected");

        await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-late"), null);

        (await _db.PaymentWebhookEvents.AnyAsync(x => x.Gateway == PaymentGateway.MercadoPago && x.EventKey == "txn-late:Failed")).Should().BeTrue();
    }

    [Fact]
    public async Task RefundWebhook_ShouldTransitionPaidToRefunded()
    {
        var order = await SeedOrderAsync(OrderStatus.Received);
        var payment = await SeedPaymentAsync(order, "txn-pay-refund", PaymentStatus.Paid);
        SetupAdapter("txn-pay-refund", "refunded");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-pay-refund"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Refunded);

        (await _db.PaymentStatusHistories.AnyAsync(x => x.PaymentId == payment.Id && x.PreviousStatus == PaymentStatus.Paid && x.NewStatus == PaymentStatus.Refunded)).Should().BeTrue();

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task ApprovedWebhook_ShouldTransitionPendingToPaid_AndOrderToReceived()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "txn-approve", PaymentStatus.Pending);
        SetupAdapter("txn-approve", "approved", isSimulated: true);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-approve"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Paid);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.Received);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task DuplicateWebhook_ShouldBeIgnored()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        await SeedPaymentAsync(order, "txn-dup", PaymentStatus.Pending);
        SetupAdapter("txn-dup", "approved");

        var first = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-dup"), null);
        var second = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-dup"), null);

        first.Processed.Should().BeTrue();
        second.Ignored.Should().BeTrue();

        (await _db.PaymentWebhookEvents.CountAsync(x => x.Gateway == PaymentGateway.MercadoPago && x.EventKey == "txn-dup:Paid")).Should().Be(1);
    }

    [Fact]
    public async Task ConcurrentDuplicateWebhook_ShouldBeIgnored_WhenUniqueConstraintRace()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        await SeedPaymentAsync(order, "txn-race", PaymentStatus.Pending);
        SetupAdapter("txn-race", "approved");

        // Simulates the any/insert race: the unique constraint on (Gateway, EventKey) rejects the
        // losing request's save. The service must treat that as an idempotent duplicate, not fail.
        var uow = new Mock<IEfUnitOfWork>();
        uow.Setup(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new DbUpdateException(
                "save failed",
                new PostgresException(
                    "duplicate key value violates unique constraint \"IX_PaymentWebhookEvents_Gateway_EventKey\"",
                    "ERROR",
                    "ERROR",
                    PostgresErrorCodes.UniqueViolation)));
        var sut = new PaymentWebhookService(_db, uow.Object, _adapterMock.Object, _notificationMock.Object, Mock.Of<IOutboxWriter>(), Mock.Of<ISubscriptionPaymentReconciler>(), Options.Create(new MercadoPagoOptions()), Mock.Of<ILogger<PaymentWebhookService>>());

        var result = await sut.ProcessMercadoPagoWebhookAsync(Payload("txn-race"), null);

        result.Ignored.Should().BeTrue();
    }

    [Fact]
    public async Task ConcurrentDifferentStateWebhook_ShouldBeIgnored_AndPreserveStateMachine()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "txn-race-diff", PaymentStatus.Pending);
        SetupAdapter("txn-race-diff", "approved");

        // A concurrent webhook already transitioned the same payment; the losing request's save
        // raises an optimistic-concurrency exception. The service must not corrupt the state machine.
        var uow = new Mock<IEfUnitOfWork>();
        var calls = 0;
        uow.Setup(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .Returns((CancellationToken ct) =>
            {
                calls++;
                if (calls == 1)
                {
                    throw new DbUpdateConcurrencyException("concurrent update", new List<IUpdateEntry>());
                }
                return _db.SaveChangesAsync(ct);
            });

        var sut = new PaymentWebhookService(_db, uow.Object, _adapterMock.Object, _notificationMock.Object, Mock.Of<IOutboxWriter>(), Mock.Of<ISubscriptionPaymentReconciler>(), Options.Create(new MercadoPagoOptions()), Mock.Of<ILogger<PaymentWebhookService>>());

        var result = await sut.ProcessMercadoPagoWebhookAsync(Payload("txn-race-diff"), null);

        result.Ignored.Should().BeTrue();

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Pending);

        (await _db.PaymentStatusHistories.CountAsync(x => x.PaymentId == payment.Id)).Should().Be(0);
        (await _db.PaymentWebhookEvents.AnyAsync(x => x.EventKey == "txn-race-diff:Paid")).Should().BeTrue();
    }

    [Fact]
    public async Task LateApprovedWebhook_ShouldNotMarkPaid_WhenOrderIsCancelled()
    {
        var order = await SeedOrderAsync(OrderStatus.Cancelled);
        var payment = await SeedPaymentAsync(order, "txn-cancelled", PaymentStatus.Pending);
        SetupAdapter("txn-cancelled", "approved");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-cancelled"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Pending);

        (await _db.PaymentStatusHistories.CountAsync(x => x.PaymentId == payment.Id && x.NewStatus == PaymentStatus.Paid)).Should().Be(0);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.Cancelled);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task LateApprovedWebhook_ShouldNotMarkPaid_WhenOrderIsDelivered()
    {
        var order = await SeedOrderAsync(OrderStatus.Delivered);
        var payment = await SeedPaymentAsync(order, "txn-delivered", PaymentStatus.Pending);
        SetupAdapter("txn-delivered", "approved");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-delivered"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Pending);

        (await _db.PaymentStatusHistories.CountAsync(x => x.PaymentId == payment.Id && x.NewStatus == PaymentStatus.Paid)).Should().Be(0);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.Delivered);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task ApprovedWebhook_ShouldNotMarkPaid_WhenGatewayTransactionBelongsToOldAttempt()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "pref_current", PaymentStatus.Pending);

        _adapterMock
            .Setup(x => x.GetPaymentDetailsAsync("pref_current", It.IsAny<Guid?>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoPaymentDetails
            {
                TransactionId = "pref_old",
                Status = "approved",
                RawPayload = "{}"
            });

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("pref_current"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Pending);

        (await _db.PaymentStatusHistories.CountAsync(x => x.PaymentId == payment.Id && x.NewStatus == PaymentStatus.Paid)).Should().Be(0);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.PendingPayment);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task RejectedWebhook_ShouldMarkPaymentFailed_ButKeepOrderPendingPayment_ForRetry()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "txn-rejected", PaymentStatus.Pending);
        SetupAdapter("txn-rejected", "rejected");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-rejected"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Failed);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.PendingPayment);

        (await _db.OrderStatusHistories.CountAsync(x => x.OrderId == order.Id && x.NewStatus == OrderStatus.Cancelled)).Should().Be(0);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task CancelledWebhook_ShouldMarkPaymentCancelled_ButKeepOrderPendingPayment_ForRetry()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "txn-mp-cancelled", PaymentStatus.Pending);
        SetupAdapter("txn-mp-cancelled", "cancelled");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-mp-cancelled"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Cancelled);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.PendingPayment);

        (await _db.OrderStatusHistories.CountAsync(x => x.OrderId == order.Id && x.NewStatus == OrderStatus.Cancelled)).Should().Be(0);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task ApprovedWebhook_ShouldNotMarkPaid_WhenGatewayAmountMismatchesOrderTotal()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "txn-amount-mismatch", PaymentStatus.Pending);
        SetupAdapter("txn-amount-mismatch", "approved", amount: order.Total - 1m, currency: "BRL");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-amount-mismatch"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Pending);

        (await _db.PaymentStatusHistories.CountAsync(x => x.PaymentId == payment.Id && x.NewStatus == PaymentStatus.Paid)).Should().Be(0);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.PendingPayment);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task ApprovedWebhook_ShouldNotMarkPaid_WhenGatewayCurrencyIsNotBrl()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "txn-currency-mismatch", PaymentStatus.Pending);
        SetupAdapter("txn-currency-mismatch", "approved", amount: order.Total, currency: "USD");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-currency-mismatch"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Pending);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.PendingPayment);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task ApprovedWebhook_ShouldNotMarkPaid_WhenGatewayAmountIsMissing()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "txn-amount-missing", PaymentStatus.Pending);
        SetupAdapter("txn-amount-missing", "approved", amount: null, currency: "BRL");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-amount-missing"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Pending);

        (await _db.PaymentStatusHistories.CountAsync(x => x.PaymentId == payment.Id && x.NewStatus == PaymentStatus.Paid)).Should().Be(0);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.PendingPayment);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task ApprovedWebhook_ShouldNotMarkPaid_WhenGatewayCurrencyIsMissing()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "txn-currency-missing", PaymentStatus.Pending);
        SetupAdapter("txn-currency-missing", "approved", amount: order.Total, currency: null);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-currency-missing"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Pending);

        (await _db.PaymentStatusHistories.CountAsync(x => x.PaymentId == payment.Id && x.NewStatus == PaymentStatus.Paid)).Should().Be(0);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.PendingPayment);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task ApprovedWebhook_ShouldMarkPaid_WhenGatewayIsExplicitlySimulated()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "txn-simulated", PaymentStatus.Pending);
        SetupAdapter("txn-simulated", "approved", amount: null, currency: null, isSimulated: true);

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-simulated"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Paid);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.Received);

        result.Processed.Should().BeTrue();
    }

    [Fact]
    public async Task ApprovedWebhook_ShouldMarkPaid_WhenGatewayAmountAndCurrencyMatch()
    {
        var order = await SeedOrderAsync(OrderStatus.PendingPayment);
        var payment = await SeedPaymentAsync(order, "txn-amount-match", PaymentStatus.Pending);
        SetupAdapter("txn-amount-match", "approved", amount: order.Total, currency: "BRL");

        var result = await _sut.ProcessMercadoPagoWebhookAsync(Payload("txn-amount-match"), null);

        var reloadedPayment = await _db.Payments.AsNoTracking().SingleAsync(x => x.Id == payment.Id);
        reloadedPayment.Status.Should().Be(PaymentStatus.Paid);

        var reloadedOrder = await _db.Orders.AsNoTracking().SingleAsync(x => x.Id == order.Id);
        reloadedOrder.Status.Should().Be(OrderStatus.Received);

        result.Processed.Should().BeTrue();
    }

    /// <summary>
    /// Order de assinatura cuja resposta da criação se perdeu: o <c>GatewayPaymentId</c> nunca foi
    /// gravado e a única pista é o id da order na notificação. Cada ambiente do Mercado Pago responde
    /// 404 para o id do outro, então a leitura de teste vem primeiro e a de produção é o fallback.
    /// </summary>
    [Fact]
    public async Task UnlinkedOrderWebhook_ShouldReadTheSandboxFirst_AndFallBackToProductionOnNotFound()
    {
        var sut = CreateService(new MercadoPagoOptions
        {
            SandboxEnabled = true,
            SandboxAccessToken = "SANDBOX-ACCESS-TOKEN"
        });

        _adapterMock
            .Setup(x => x.GetOrderDetailsAsync("ORDTSTSEMVINCULO", true, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("not found", null, System.Net.HttpStatusCode.NotFound));
        _adapterMock
            .Setup(x => x.GetOrderDetailsAsync("ORDTSTSEMVINCULO", false, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoOrderDetails
            {
                OrderId = "ORDTSTSEMVINCULO",
                Status = "pending",
                RawPayload = "{}"
            });

        var result = await sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTSTSEMVINCULO"), null);

        result.PaymentNotFound.Should().BeTrue();

        _adapterMock.Verify(
            x => x.GetOrderDetailsAsync("ORDTSTSEMVINCULO", true, It.IsAny<CancellationToken>()),
            Times.Once);
        _adapterMock.Verify(
            x => x.GetOrderDetailsAsync("ORDTSTSEMVINCULO", false, It.IsAny<CancellationToken>()),
            Times.Once);
    }

    /// <summary>
    /// Sem o token de teste o adapter se recusa a usar o de produção, e a leitura de teste viraria
    /// um 500 que o Mercado Pago reenviaria para sempre. Como é só leitura, a tentativa é pulada.
    /// </summary>
    [Fact]
    public async Task UnlinkedOrderWebhook_ShouldSkipTheSandboxRead_WhenTheSandboxTokenIsMissing()
    {
        var sut = CreateService(new MercadoPagoOptions
        {
            SandboxEnabled = true,
            SandboxAccessToken = string.Empty
        });

        _adapterMock
            .Setup(x => x.GetOrderDetailsAsync("ORDTSTSEMSANDBOX", false, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoOrderDetails
            {
                OrderId = "ORDTSTSEMSANDBOX",
                Status = "pending",
                RawPayload = "{}"
            });

        var result = await sut.ProcessMercadoPagoWebhookAsync(Payload("ORDTSTSEMSANDBOX"), null);

        result.PaymentNotFound.Should().BeTrue();

        _adapterMock.Verify(
            x => x.GetOrderDetailsAsync(It.IsAny<string>(), true, It.IsAny<CancellationToken>()),
            Times.Never);
    }

    private PaymentWebhookService CreateService(MercadoPagoOptions options) => new(
        _db,
        new EfUnitOfWork(_db),
        _adapterMock.Object,
        _notificationMock.Object,
        Mock.Of<IOutboxWriter>(),
        Mock.Of<ISubscriptionPaymentReconciler>(),
        Options.Create(options),
        Mock.Of<ILogger<PaymentWebhookService>>());

    private void SetupAdapter(string transactionId, string status, decimal? amount = null, string? currency = null, bool isSimulated = false)
    {
        _adapterMock
            .Setup(x => x.GetPaymentDetailsAsync(transactionId, It.IsAny<Guid?>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoPaymentDetails
            {
                TransactionId = transactionId,
                Status = status,
                Amount = amount,
                CurrencyId = currency,
                IsSimulated = isSimulated,
                RawPayload = "{}"
            });
    }

    private static string Payload(string transactionId)
        => $"{{\"type\":\"payment\",\"data\":{{\"id\":\"{transactionId}\"}}}}";

    private async Task<Order> SeedOrderAsync(OrderStatus status)
    {
        var order = new Order
        {
            Code = Guid.NewGuid().ToString("N")[..16],
            CustomerUserId = Guid.NewGuid(),
            StoreId = Guid.NewGuid(),
            FulfillmentType = FulfillmentType.Delivery,
            PaymentMethod = PaymentMethod.CardOnline,
            Status = status,
            Subtotal = 30m,
            DeliveryFee = 5m,
            Total = 35m
        };

        _db.Orders.Add(order);
        await _db.SaveChangesAsync();
        return order;
    }

    private async Task<Payment> SeedPaymentAsync(Order order, string transactionId, PaymentStatus status)
    {
        var payment = new Payment
        {
            OrderId = order.Id,
            Gateway = PaymentGateway.MercadoPago,
            GatewayTransactionId = transactionId,
            Method = PaymentMethod.CardOnline,
            Amount = order.Total,
            Status = status
        };

        _db.Payments.Add(payment);
        await _db.SaveChangesAsync();
        return payment;
    }
}
