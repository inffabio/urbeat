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
/// Criação do pagamento da mensalidade. O que importa aqui é o contrato com o gateway: o PIX
/// precisa levar uma expiração explícita (é a âncora que faz a cobrança <c>Pending</c> vencer e
/// liberar nova tentativa) e o cartão não pode herdá-la.
/// </summary>
public sealed class SellerSubscriptionPaymentServiceTests : IDisposable
{
    private readonly ApplicationDbContext _db;
    private readonly Mock<IMercadoPagoCheckoutAdapter> _adapter = new();
    private readonly SellerSubscriptionPaymentService _sut;
    private MercadoPagoPaymentCreateRequest? _capturedRequest;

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
    public async Task PixPayment_ShouldSendExpirationAnchorAndThePersistedAmount()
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
        captured.Token.Should().BeNull();

        captured.DateOfExpirationUtc.Should().NotBeNull(
            "sem a expiração explicitada o PIX pendente nunca vence e a tela não libera nova tentativa");
        captured.DateOfExpirationUtc!.Value.Should().BeCloseTo(
            DateTime.UtcNow.AddHours(24),
            TimeSpan.FromMinutes(2));
    }

    [Fact]
    public async Task CardPayment_ShouldNotSendPixExpiration()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        SetupAdapter(new MercadoPagoPaymentResult
        {
            PaymentId = "mp-card-1",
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

        var captured = _capturedRequest;
        captured.Should().NotBeNull();
        captured!.Token.Should().Be("brick-card-token");
        captured.Installments.Should().Be(1);
        captured.DateOfExpirationUtc.Should().BeNull(
            "a expiração é do PIX; cartão sem expiração deixaria a cobrança pendente para sempre");
    }

    private void SetupAdapter(MercadoPagoPaymentResult gatewayResult)
    {
        _adapter
            .Setup(x => x.CreatePaymentAsync(
                It.IsAny<MercadoPagoPaymentCreateRequest>(),
                null,
                It.IsAny<CancellationToken>()))
            .Callback<MercadoPagoPaymentCreateRequest, Guid?, CancellationToken>(
                (request, _, _) => _capturedRequest = request)
            .ReturnsAsync(gatewayResult);
    }

    private static MercadoPagoPaymentResult PendingPixResult() => new()
    {
        PaymentId = "mp-pix-1",
        Status = "pending",
        StatusDetail = "pending_waiting_transfer",
        PaymentMethodId = "pix",
        PaymentTypeId = "bank_transfer",
        Amount = 99.90m,
        CurrencyId = "BRL",
        QrCode = "000201-QR-CODE",
        QrCodeBase64 = "iVBORw0KGgo=",
        ExpiresAtUtc = DateTime.UtcNow.AddHours(24)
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
