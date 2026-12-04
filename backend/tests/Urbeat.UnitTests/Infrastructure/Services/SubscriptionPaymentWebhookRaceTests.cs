using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Subscriptions;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services;
using Urbeat.Infrastructure.Services.Payments;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// Contrato de entrega do webhook de assinatura sob concorrência. A confirmação de pagamento não
/// pode virar 200 quando as corridas se repetem: o Mercado Pago encerra a entrega e não existe job
/// que reconculie a cobrança, então o pagamento ficaria pendente e o PIX vencido liberaria outra
/// cobrança. A primeira corrida perde e repete; se a repetição também perder, a entrega falha (5xx)
/// para o gateway reenviar a notificação.
/// </summary>
public sealed class SubscriptionPaymentWebhookRaceTests : IDisposable
{
    private static readonly Guid ChargeId = Guid.CreateVersion7();

    private readonly ApplicationDbContext _db;
    private readonly Mock<IMercadoPagoCheckoutAdapter> _adapter = new();
    private readonly Mock<ISubscriptionPaymentReconciler> _reconciler = new();
    private readonly Mock<IEfUnitOfWork> _unitOfWork = new();

    public SubscriptionPaymentWebhookRaceTests()
    {
        _db = new ApplicationDbContext(
            new DbContextOptionsBuilder<ApplicationDbContext>()
                .UseInMemoryDatabase($"urbeat-subscription-webhook-race-{Guid.NewGuid():N}")
                .Options);

        _adapter
            .Setup(x => x.GetOrderDetailsAsync("ORDTST01RACE", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoOrderDetails
            {
                OrderId = "ORDTST01RACE",
                Status = "approved",
                StatusDetail = "accredited",
                Amount = 99.90m,
                CurrencyId = "BRL",
                ExternalReference = ChargeId.ToString(),
                DateApprovedUtc = DateTime.UtcNow,
                RawPayload = "{}"
            });

        _reconciler
            .Setup(x => x.FindChargeIdByGatewayPaymentIdAsync("ORDTST01RACE", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SubscriptionChargeLookup(ChargeId, false));

        _reconciler
            .Setup(x => x.ApplyAsync(
                It.IsAny<Guid>(),
                It.IsAny<SubscriptionGatewayPayment>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task ConcurrencyLossOnTheFirstAttempt_ShouldRetryAndDeliver()
    {
        _unitOfWork
            .SetupSequence(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new DbUpdateConcurrencyException("row version changed"))
            .ReturnsAsync(1);

        var result = await CreateSut().ProcessMercadoPagoWebhookAsync(Payload(), ipAddress: null);

        result.Processed.Should().BeTrue();
        _reconciler.Verify(x => x.ApplyAsync(
            ChargeId,
            It.IsAny<SubscriptionGatewayPayment>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Exactly(2), "a repetição relê o estado e aplica de novo");
        _unitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [Fact]
    public async Task ConcurrencyLossOnEveryAttempt_ShouldFailTheDelivery_SoMercadoPagoRetries()
    {
        _unitOfWork
            .Setup(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new DbUpdateConcurrencyException("row version changed"));

        var act = () => CreateSut().ProcessMercadoPagoWebhookAsync(Payload(), ipAddress: null);

        await act.Should().ThrowAsync<DbUpdateConcurrencyException>(
            "responder 200 faria o Mercado Pago descartar a confirmação do pagamento");
        _unitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    /// <summary>
    /// Replay concorrente (outro webhook já gravou o <c>EventKey</c>) é idempotente: não é falha de
    /// entrega e a resposta continua 200.
    /// </summary>
    [Fact]
    public async Task UniqueViolationOnTheEventKey_ShouldBeTreatedAsAnIdempotentReplay()
    {
        _unitOfWork
            .Setup(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new DbUpdateException(
                "save failed",
                new Npgsql.PostgresException(
                    "duplicate key value violates unique constraint \"IX_SubscriptionWebhookEvents_EventKey\"",
                    "ERROR",
                    "ERROR",
                    Npgsql.PostgresErrorCodes.UniqueViolation)));

        var result = await CreateSut().ProcessMercadoPagoWebhookAsync(Payload(), ipAddress: null);

        result.Ignored.Should().BeTrue();
        result.Processed.Should().BeFalse();
    }

    private PaymentWebhookService CreateSut() => new(
        _db,
        _unitOfWork.Object,
        _adapter.Object,
        Mock.Of<INotificationService>(),
        Mock.Of<IOutboxWriter>(),
        _reconciler.Object,
        Options.Create(new MercadoPagoOptions()),
        Mock.Of<ILogger<PaymentWebhookService>>());

    private static string Payload()
        => """{"type":"payment","data":{"id":"ORDTST01RACE"}}""";
}
