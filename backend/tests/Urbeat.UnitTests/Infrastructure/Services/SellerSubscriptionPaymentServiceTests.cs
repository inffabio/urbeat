using FluentAssertions;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Subscriptions;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;
using Urbeat.Infrastructure.Services.Payments;
using Xunit;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// Criação do pagamento da mensalidade. O que importa aqui é o contrato com o gateway: o valor
/// cobrado é sempre o da cobrança persistida (nunca o que o navegador manda), o PIX leva o CPF
/// normalizado e o cartão leva só o token do Payment Brick — a expiração do PIX passou a ser
/// resolvida no adapter, que é quem fala com a Orders API.
/// </summary>
public sealed class SellerSubscriptionPaymentServiceTests : IDisposable
{
    private readonly ApplicationDbContext _db;
    private readonly Mock<IMercadoPagoCheckoutAdapter> _adapter = new();
    private readonly SellerSubscriptionPaymentService _sut;
    private MercadoPagoOrderPaymentRequest? _capturedRequest;

    public SellerSubscriptionPaymentServiceTests()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-subscription-payment-{Guid.NewGuid():N}")
            .Options;
        _db = new ApplicationDbContext(options);

        var reconciler = new Mock<ISubscriptionPaymentReconciler>();
        reconciler
            .Setup(x => x.ApplyAsync(
                It.IsAny<Guid>(),
                It.IsAny<SubscriptionGatewayPayment>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        _sut = new SellerSubscriptionPaymentService(
            _db,
            _adapter.Object,
            reconciler.Object,
            Options.Create(new MercadoPagoOptions
            {
                PublicKey = "TEST-PUBLIC-KEY",
                AllowSimulation = false
            }),
            new EfUnitOfWork(_db),
            Mock.Of<ILogger<SellerSubscriptionPaymentService>>());
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task PixPayment_ShouldSendThePersistedAmountAndTheNormalizedPayerCpf()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        SetupAdapter(PendingPixResult());

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.Pix,
            PayerCpf = "123.456.789-09"
        }, ipAddress: null);

        result.Response.Should().NotBeNull();
        result.ValidationError.Should().BeNull();

        var captured = _capturedRequest;
        captured.Should().NotBeNull();
        captured!.Amount.Should().Be(99.90m, "o valor cobrado é sempre o da cobrança persistida");
        captured.PaymentMethodId.Should().Be("pix");
        captured.PaymentTypeId.Should().Be("bank_transfer");
        captured.PayerCpf.Should().Be("12345678909");
        captured.PayerEmail.Should().Be("lojista@urbeat.local");
        captured.ExternalReference.Should().Be(chargeId.ToString());
        captured.Token.Should().BeNull("PIX não leva token de cartão");
        captured.Installments.Should().BeNull("parcelas são campo de cartão na Orders API");
        captured.IdempotencyKey.Should().StartWith($"sub-charge:{chargeId}:");
    }

    [Fact]
    public async Task PixPayment_ShouldExposeTheOrderIdAsThePaymentId()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        var pix = PendingPixResult();
        SetupAdapter(pix);

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.Pix,
            PayerCpf = "123.456.789-09"
        }, ipAddress: null);

        var response = result.Response!;
        response.PaymentId.Should().Be(pix.OrderId, "o id do pagamento na Orders API é o id da order");
        response.Status.Should().Be("pending");
        response.StatusDetail.Should().Be("pending_waiting_transfer");
    }

    [Fact]
    public async Task CardPayment_ShouldSendTheBrickTokenAndInstallmentsWithoutPayerCpf()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        SetupAdapter(new MercadoPagoOrderPaymentResult
        {
            OrderId = "ORD01JCARDPAY",
            Status = "approved",
            StatusDetail = "accredited",
            PaymentMethodId = "visa",
            PaymentTypeId = "credit_card",
            Amount = 99.90m,
            CurrencyId = "BRL"
        });

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.CreditCard,
            CardToken = "brick-card-token",
            PaymentMethodId = "visa",
            PaymentTypeId = "credit_card",
            Installments = 1
        }, ipAddress: null);

        result.Response.Should().NotBeNull();
        result.Response!.Status.Should().Be("approved");

        var captured = _capturedRequest;
        captured.Should().NotBeNull();
        captured!.Token.Should().Be("brick-card-token");
        captured.Installments.Should().Be(1);
        captured.PaymentMethodId.Should().Be("visa");
        captured.PaymentTypeId.Should().Be("credit_card");
        captured.PayerCpf.Should().BeNull("o CPF é exigido só no PIX");
    }

    [Fact]
    public async Task CardPayment_ShouldDefaultInstallmentsToOne_WhenTheBrickOmitsIt()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        SetupAdapter(ApprovedCardResult());

        await _sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.CreditCard,
            CardToken = "brick-card-token",
            PaymentMethodId = "visa",
            Installments = null
        }, ipAddress: null);

        _capturedRequest!.Installments.Should().Be(1);
        _capturedRequest.PaymentTypeId.Should().Be("credit_card");
    }

    [Fact]
    public async Task CreatePayment_ShouldReturnGatewayError_WhenMercadoPagoRejectsTheRequest()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                "Mercado Pago order creation failed: BadRequest - invalid payment method",
                inner: null,
                System.Net.HttpStatusCode.BadRequest));

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.Pix,
            PayerCpf = "123.456.789-09"
        }, ipAddress: null);

        result.Response.Should().BeNull();
        result.GatewayError.Should().NotBeNullOrWhiteSpace();
        result.GatewayUnavailable.Should().BeFalse("400 é recusa do gateway, não indisponibilidade");

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway,
            "uma recusa não pode consumir a cobrança: o lojista precisa poder tentar de novo");
        charge.LastPaymentAttemptAtUtc.Should().BeNull();
    }

    private void SetupAdapter(MercadoPagoOrderPaymentResult gatewayResult)
    {
        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<CancellationToken>()))
            .Callback<MercadoPagoOrderPaymentRequest, CancellationToken>(
                (request, _) => _capturedRequest = request)
            .ReturnsAsync(gatewayResult);
    }

    private static MercadoPagoOrderPaymentResult PendingPixResult() => new()
    {
        OrderId = "ORDTST01PIXPAY",
        Status = "pending",
        StatusDetail = "pending_waiting_transfer",
        PaymentMethodId = "pix",
        PaymentTypeId = "bank_transfer",
        Amount = 99.90m,
        CurrencyId = "BRL",
        QrCode = "000201-QR-CODE",
        QrCodeBase64 = "iVBORw0KGgo=",
        TicketUrl = "https://mercadopago.test/ticket",
        ExpiresAtUtc = DateTime.UtcNow.AddHours(24)
    };

    private static MercadoPagoOrderPaymentResult ApprovedCardResult() => new()
    {
        OrderId = "ORDTST01CARDPAY",
        Status = "approved",
        StatusDetail = "accredited",
        PaymentMethodId = "visa",
        PaymentTypeId = "credit_card",
        Amount = 99.90m,
        CurrencyId = "BRL"
    };

    private async Task<(Guid SellerId, Guid ChargeId)> SeedPayableChargeAsync()
    {
        var sellerId = Guid.CreateVersion7();
        _db.Users.Add(new IdentityUser<Guid>
        {
            Id = sellerId,
            UserName = "lojista@urbeat.local",
            Email = "lojista@urbeat.local",
            NormalizedUserName = "LOJISTA@URBEAT.LOCAL",
            NormalizedEmail = "LOJISTA@URBEAT.LOCAL",
            EmailConfirmed = true
        });

        var now = DateTime.UtcNow;
        var charge = new SellerSubscriptionCharge
        {
            SellerUserId = sellerId,
            StoreId = Guid.CreateVersion7(),
            PlanNameSnapshot = "Plano Pro",
            Amount = 99.90m,
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            Status = SellerSubscriptionChargeStatus.AwaitingGateway,
            DueDateUtc = now.AddDays(3),
            BillingPeriodStartUtc = now,
            BillingPeriodEndUtc = now.AddMonths(1),
            IdempotencyKey = $"test-charge-{Guid.NewGuid():N}"
        };
        _db.SellerSubscriptionCharges.Add(charge);
        await _db.SaveChangesAsync();

        return (sellerId, charge.Id);
    }
}
