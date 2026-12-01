using FluentAssertions;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Services;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// Regra única de "pagável" da cobrança da assinatura. Um PIX já criado espera o pagamento;
/// um cartão em análise não tem expiração e também não pode ser reofertado, porque o
/// Mercado Pago ainda pode aprová-lo e o lojista pagaria o mesmo ciclo duas vezes.
/// </summary>
public sealed class SubscriptionChargeMappingTests
{
    private static readonly DateTime Now = new(2026, 12, 1, 15, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void IsPayable_ShouldBeFalse_WhenChargeIsPaid()
    {
        var charge = CreateCharge(SellerSubscriptionChargeStatus.Paid);

        SubscriptionChargeMapping.IsPayable(charge, Now).Should().BeFalse();
    }

    [Fact]
    public void IsPayable_ShouldBeFalse_WhenChargeIsCancelled()
    {
        var charge = CreateCharge(SellerSubscriptionChargeStatus.Cancelled);

        SubscriptionChargeMapping.IsPayable(charge, Now).Should().BeFalse();
    }

    [Fact]
    public void IsPayable_ShouldBeFalse_WhenPendingWithoutExpiry()
    {
        // Cartão em análise: sem data de expiração, o gateway ainda pode aprovar.
        var charge = CreateCharge(SellerSubscriptionChargeStatus.Pending);

        SubscriptionChargeMapping.IsPayable(charge, Now).Should().BeFalse();
    }

    [Fact]
    public void IsPayable_ShouldBeFalse_WhenPendingPixHasNotExpired()
    {
        var charge = CreateCharge(
            SellerSubscriptionChargeStatus.Pending,
            paymentExpiresAtUtc: Now.AddMinutes(30));

        SubscriptionChargeMapping.IsPayable(charge, Now).Should().BeFalse();
    }

    [Fact]
    public void IsPayable_ShouldBeTrue_WhenPendingPixHasExpired()
    {
        var charge = CreateCharge(
            SellerSubscriptionChargeStatus.Pending,
            paymentExpiresAtUtc: Now.AddMinutes(-1));

        SubscriptionChargeMapping.IsPayable(charge, Now).Should().BeTrue();
    }

    [Fact]
    public void IsPayable_ShouldBeTrue_WhenChargeWaitsForGateway()
    {
        var charge = CreateCharge(SellerSubscriptionChargeStatus.AwaitingGateway);

        SubscriptionChargeMapping.IsPayable(charge, Now).Should().BeTrue();
    }

    [Fact]
    public void IsPayable_ShouldBeTrue_WhenChargeWasRefusedBeforeDueDate()
    {
        var charge = CreateCharge(SellerSubscriptionChargeStatus.Failed);

        SubscriptionChargeMapping.IsPayable(charge, Now).Should().BeTrue();
    }

    [Fact]
    public void BuildStatusLabel_ShouldNotCallChargeOverdue_DuringEveningOfLocalDueDate()
    {
        // Vencimento 01/06 00:00 em São Paulo (03:00Z); 02:00Z do dia seguinte ainda é 01/06 23:00 local.
        var charge = CreateCharge(
            SellerSubscriptionChargeStatus.Failed,
            dueDateUtc: new DateTime(2026, 6, 1, 3, 0, 0, DateTimeKind.Utc));

        SubscriptionChargeMapping
            .BuildStatusLabel(charge, new DateTime(2026, 6, 2, 2, 0, 0, DateTimeKind.Utc))
            .Should().Be("Pagamento recusado");
    }

    [Fact]
    public void BuildStatusLabel_ShouldCallChargeOverdue_AfterLocalMidnight()
    {
        var charge = CreateCharge(
            SellerSubscriptionChargeStatus.Failed,
            dueDateUtc: new DateTime(2026, 6, 1, 3, 0, 0, DateTimeKind.Utc));

        SubscriptionChargeMapping
            .BuildStatusLabel(charge, new DateTime(2026, 6, 2, 4, 0, 0, DateTimeKind.Utc))
            .Should().Be("Pagamento recusado e cobrança vencida");
    }

    [Fact]
    public void BuildStatusLabel_ShouldDistinguishPixFromCardUnderReview()
    {
        var pix = CreateCharge(SellerSubscriptionChargeStatus.Pending);
        pix.GatewayPaymentMethodId = "pix";
        pix.GatewayPaymentTypeId = "bank_transfer";

        var card = CreateCharge(SellerSubscriptionChargeStatus.Pending);

        SubscriptionChargeMapping.BuildStatusLabel(pix, Now).Should().Be("PIX aguardando pagamento");
        SubscriptionChargeMapping.BuildStatusLabel(card, Now).Should().Be("Pagamento em análise");
    }

    private static SellerSubscriptionCharge CreateCharge(
        SellerSubscriptionChargeStatus status,
        DateTime? dueDateUtc = null,
        DateTime? paymentExpiresAtUtc = null)
    {
        var due = dueDateUtc ?? Now.AddDays(-5);

        return new SellerSubscriptionCharge
        {
            SellerUserId = Guid.NewGuid(),
            StoreId = Guid.NewGuid(),
            PlanNameSnapshot = "Plano Pro",
            Amount = 99.90m,
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            Status = status,
            DueDateUtc = due,
            BillingPeriodStartUtc = due,
            BillingPeriodEndUtc = due.AddMonths(1),
            IdempotencyKey = $"test:{Guid.NewGuid():N}",
            PaymentExpiresAtUtc = paymentExpiresAtUtc
        };
    }
}
