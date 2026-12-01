using FluentAssertions;
using Urbeat.Application.DTOs;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// O preço do plano é a autoridade: editar o plano reprecifica os contratos vigentes, para cima
/// ou para baixo, sem tocar em cobranças que já têm objeto no gateway nem no histórico.
/// </summary>
public sealed class PlanRepricingTests : IDisposable
{
    private static readonly Guid AdminUserId = Guid.NewGuid();

    private readonly ApplicationDbContext _db;
    private readonly PlanService _sut;

    public PlanRepricingTests()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-plan-repricing-{Guid.NewGuid()}")
            .Options;
        _db = new ApplicationDbContext(options);
        _sut = new PlanService(_db, new EfUnitOfWork(_db));
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task UpdateAsync_PriceIncrease_ShouldRepriceMonthlySubscriptionAndOpenCharge()
    {
        var plan = AddPlan(19.90m);
        var subscription = AddSubscription(plan, 19.90m);
        var openCharge = AddCharge(plan, subscription, 19.90m, SellerSubscriptionChargeStatus.AwaitingGateway);
        await _db.SaveChangesAsync();

        var result = await _sut.UpdateAsync(plan.Id, UpdateRequest("Começar", 29.90m), AdminUserId);

        result.Should().NotBeNull();

        var persistedSubscription = await _db.SellerSubscriptions.SingleAsync();
        persistedSubscription.PlanAmount.Should().Be(29.90m);

        var persistedCharge = await _db.SellerSubscriptionCharges.SingleAsync();
        persistedCharge.Amount.Should().Be(29.90m);
        persistedCharge.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
        persistedCharge.Id.Should().Be(openCharge.Id);

        var audit = await _db.AuditLogs.SingleAsync();
        audit.Event.Should().Be(PlanService.PlanPriceUpdatedAuditEvent);
        audit.Entity.Should().Be(nameof(Plan));
        audit.EntityId.Should().Be(plan.Id);
        audit.UserId.Should().Be(AdminUserId);
        audit.ActorUserId.Should().Be(AdminUserId);
        audit.Description.Should().Contain("19,90").And.Contain("29,90");

        var change = await _db.SellerSubscriptionChanges.SingleAsync();
        change.SubscriptionId.Should().Be(subscription.Id);
        change.PreviousPlanAmount.Should().Be(19.90m);
        change.NewPlanAmount.Should().Be(29.90m);
        change.ChangedByUserId.Should().Be(AdminUserId);
        change.Reason.Should().Be(PlanService.SubscriptionRepricingChangeReason);
    }

    [Fact]
    public async Task UpdateAsync_PriceDecrease_ShouldRepriceTheSameWay()
    {
        var plan = AddPlan(29.90m);
        var subscription = AddSubscription(plan, 29.90m);
        AddCharge(plan, subscription, 29.90m, SellerSubscriptionChargeStatus.AwaitingGateway);
        await _db.SaveChangesAsync();

        await _sut.UpdateAsync(plan.Id, UpdateRequest("Começar", 19.90m), AdminUserId);

        (await _db.SellerSubscriptions.SingleAsync()).PlanAmount.Should().Be(19.90m);
        (await _db.SellerSubscriptionCharges.SingleAsync()).Amount.Should().Be(19.90m);
        (await _db.SellerSubscriptionChanges.SingleAsync()).NewPlanAmount.Should().Be(19.90m);
    }

    [Fact]
    public async Task UpdateAsync_ShouldNeverTouchChargesThatHaveGatewayPaymentOrAreClosed()
    {
        var plan = AddPlan(19.90m);
        var subscription = AddSubscription(plan, 19.90m);

        var pending = AddCharge(plan, subscription, 19.90m, SellerSubscriptionChargeStatus.Pending);
        pending.GatewayPaymentId = "mp-pending";
        var paid = AddCharge(plan, subscription, 19.90m, SellerSubscriptionChargeStatus.Paid);
        paid.GatewayPaymentId = "mp-paid";
        paid.PaidAtUtc = DateTime.UtcNow;
        var failed = AddCharge(plan, subscription, 19.90m, SellerSubscriptionChargeStatus.Failed);
        failed.GatewayPaymentId = "mp-failed";
        var cancelled = AddCharge(plan, subscription, 19.90m, SellerSubscriptionChargeStatus.Cancelled);
        var awaitingWithGatewayPayment = AddCharge(plan, subscription, 19.90m, SellerSubscriptionChargeStatus.AwaitingGateway);
        awaitingWithGatewayPayment.GatewayPaymentId = "mp-awaiting-but-created";
        await _db.SaveChangesAsync();

        await _sut.UpdateAsync(plan.Id, UpdateRequest("Começar", 29.90m), AdminUserId);

        var charges = await _db.SellerSubscriptionCharges.OrderBy(x => x.Id).ToListAsync();
        charges.Should().OnlyContain(x => x.Amount == 19.90m);
    }

    [Fact]
    public async Task UpdateAsync_ShouldLeaveSubscriptionChargeHistoryUntouched()
    {
        var plan = AddPlan(19.90m);
        var subscription = AddSubscription(plan, 19.90m);
        AddCharge(plan, subscription, 19.90m, SellerSubscriptionChargeStatus.AwaitingGateway);
        _db.SellerSubscriptionChargeHistories.Add(new SellerSubscriptionChargeHistory
        {
            SellerUserId = subscription.SellerUserId,
            GatewayChargeId = "mp-history",
            GatewayStatus = "approved",
            BillingStatus = SellerSubscriptionBillingStatus.Active,
            DueDateUtc = DateTime.UtcNow.AddMonths(-1),
            PaidAtUtc = DateTime.UtcNow.AddMonths(-1),
            Amount = 19.90m
        });
        await _db.SaveChangesAsync();

        await _sut.UpdateAsync(plan.Id, UpdateRequest("Começar", 29.90m), AdminUserId);

        var history = await _db.SellerSubscriptionChargeHistories.SingleAsync();
        history.Amount.Should().Be(19.90m);
        history.GatewayStatus.Should().Be("approved");
    }

    [Fact]
    public async Task UpdateAsync_AnnualSubscription_ShouldUseRecalculatedAnnualTotal()
    {
        var plan = AddPlan(19.90m, annualEnabled: true, annualDiscountPercent: 20);
        var subscription = AddSubscription(plan, 191.04m, SubscriptionBillingPeriod.Annual);
        AddCharge(plan, subscription, 191.04m, SellerSubscriptionChargeStatus.AwaitingGateway);
        await _db.SaveChangesAsync();

        await _sut.UpdateAsync(plan.Id, UpdateRequest("Começar", 29.90m), AdminUserId);

        // 29,90 * 12 * 0,80 = 287,04
        (await _db.SellerSubscriptions.SingleAsync()).PlanAmount.Should().Be(287.04m);
        (await _db.SellerSubscriptionCharges.SingleAsync()).Amount.Should().Be(287.04m);
    }

    [Fact]
    public async Task UpdateAsync_ShouldRecalculateAnnualTotal_WhenOnlyDiscountChanges()
    {
        var plan = AddPlan(29.90m, annualEnabled: true, annualDiscountPercent: 0);
        var subscription = AddSubscription(plan, 358.80m, SubscriptionBillingPeriod.Annual);
        await _db.SaveChangesAsync();

        var request = new UpdatePlanRequestDto
        {
            Name = "Começar",
            Description = "Plano",
            AnnualDiscountPercent = 10
        };

        await _sut.UpdateAsync(plan.Id, request, AdminUserId);

        // 29,90 * 12 * 0,90 = 322,92
        (await _db.SellerSubscriptions.SingleAsync()).PlanAmount.Should().Be(322.92m);
    }

    [Fact]
    public async Task UpdateAsync_UnsupportedPeriod_ShouldKeepAmountAndStillSucceed()
    {
        var plan = AddPlan(19.90m, annualEnabled: true);
        var monthly = AddSubscription(plan, 19.90m);
        var annual = AddSubscription(plan, 199.00m, SubscriptionBillingPeriod.Annual);
        await _db.SaveChangesAsync();

        var request = new UpdatePlanRequestDto
        {
            Name = "Começar",
            Description = "Plano",
            AnnualEnabled = false
        };

        var result = await _sut.UpdateAsync(plan.Id, request, AdminUserId);

        result.Should().NotBeNull();
        result!.AnnualEnabled.Should().BeFalse();

        var subscriptions = await _db.SellerSubscriptions.ToListAsync();
        subscriptions.Single(x => x.Id == annual.Id).PlanAmount.Should().Be(199.00m);
        subscriptions.Single(x => x.Id == monthly.Id).PlanAmount.Should().Be(19.90m);

        // Nenhum histórico é gravado para um contrato que não pôde ser reprecificado.
        (await _db.SellerSubscriptionChanges.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task UpdateAsync_ShouldIncludeTrialOverdueAndBlocked_ButSkipEndedAndUnlinked()
    {
        var plan = AddPlan(19.90m);
        var trial = AddSubscription(plan, 19.90m, trialEndsAtUtc: DateTime.UtcNow.AddDays(5));
        var overdue = AddSubscription(plan, 19.90m, status: SellerSubscriptionBillingStatus.Overdue);
        var blocked = AddSubscription(plan, 19.90m, status: SellerSubscriptionBillingStatus.Blocked);
        var ended = AddSubscription(plan, 19.90m, endDateUtc: DateTime.UtcNow.AddDays(-1));
        var unlinked = AddSubscription(plan, 19.90m);
        unlinked.PlanId = null;
        await _db.SaveChangesAsync();

        await _sut.UpdateAsync(plan.Id, UpdateRequest("Começar", 29.90m), AdminUserId);

        var subscriptions = await _db.SellerSubscriptions.ToListAsync();
        subscriptions.Single(x => x.Id == trial.Id).PlanAmount.Should().Be(29.90m);
        subscriptions.Single(x => x.Id == overdue.Id).PlanAmount.Should().Be(29.90m);
        subscriptions.Single(x => x.Id == blocked.Id).PlanAmount.Should().Be(29.90m);
        subscriptions.Single(x => x.Id == ended.Id).PlanAmount.Should().Be(19.90m);
        subscriptions.Single(x => x.Id == unlinked.Id).PlanAmount.Should().Be(19.90m);
    }

    [Fact]
    public async Task UpdateAsync_ShouldPreserveSubscriptionSnapshotsAndState()
    {
        var plan = AddPlan(19.90m);
        var subscription = AddSubscription(plan, 19.90m);
        subscription.PlanDescriptionSnapshot = "Descrição contratada";
        subscription.TrialDaysSnapshot = 12;
        subscription.AnnualDiscountPercentSnapshot = 5;
        subscription.PlanLevelSnapshot = 3;
        var nextBilling = subscription.NextBillingDateUtc;
        await _db.SaveChangesAsync();

        await _sut.UpdateAsync(plan.Id, UpdateRequest("Começar", 29.90m), AdminUserId);

        var persisted = await _db.SellerSubscriptions.SingleAsync();
        persisted.PlanDescriptionSnapshot.Should().Be("Descrição contratada");
        persisted.TrialDaysSnapshot.Should().Be(12);
        persisted.AnnualDiscountPercentSnapshot.Should().Be(5);
        persisted.PlanLevelSnapshot.Should().Be(3);
        persisted.NextBillingDateUtc.Should().Be(nextBilling);
        persisted.BillingPeriod.Should().Be(SubscriptionBillingPeriod.Monthly);
    }

    [Fact]
    public async Task UpdateAsync_RenamingPlan_ShouldPropagateDisplayName()
    {
        var plan = AddPlan(19.90m);
        var subscription = AddSubscription(plan, 19.90m);
        AddCharge(plan, subscription, 19.90m, SellerSubscriptionChargeStatus.AwaitingGateway);
        await _db.SaveChangesAsync();

        await _sut.UpdateAsync(plan.Id, UpdateRequest("Crescer", 19.90m), AdminUserId);

        (await _db.SellerSubscriptions.SingleAsync()).PlanName.Should().Be("Crescer");
        (await _db.SellerSubscriptionCharges.SingleAsync()).PlanNameSnapshot.Should().Be("Crescer");
    }

    [Fact]
    public async Task UpdateAsync_WithoutPriceOrNameChange_ShouldNotWriteRepricingRows()
    {
        var plan = AddPlan(19.90m);
        var subscription = AddSubscription(plan, 19.90m);
        AddCharge(plan, subscription, 19.90m, SellerSubscriptionChargeStatus.AwaitingGateway);
        await _db.SaveChangesAsync();

        var request = new UpdatePlanRequestDto
        {
            Name = "Começar",
            Description = "Novo texto",
            Benefits = ["Novo benefício"]
        };

        await _sut.UpdateAsync(plan.Id, request, AdminUserId);

        (await _db.SellerSubscriptionChanges.CountAsync()).Should().Be(0);
        var charge = await _db.SellerSubscriptionCharges.SingleAsync();
        charge.Amount.Should().Be(19.90m);
        charge.UpdatedAtUtc.Should().BeNull();
    }

    [Fact]
    public async Task UpdateAsync_PlanWithoutSubscriptions_ShouldWriteOnlyTheAudit()
    {
        var plan = AddPlan(19.90m);
        await _db.SaveChangesAsync();

        await _sut.UpdateAsync(plan.Id, UpdateRequest("Começar", 29.90m), AdminUserId);

        (await _db.AuditLogs.CountAsync()).Should().Be(1);
        (await _db.SellerSubscriptionChanges.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task UpdateAsync_WithoutActor_ShouldStillReprice_ButSkipThePerContractHistory()
    {
        var plan = AddPlan(19.90m);
        var subscription = AddSubscription(plan, 19.90m);
        AddCharge(plan, subscription, 19.90m, SellerSubscriptionChargeStatus.AwaitingGateway);
        await _db.SaveChangesAsync();

        await _sut.UpdateAsync(plan.Id, UpdateRequest("Começar", 29.90m));

        (await _db.SellerSubscriptions.SingleAsync()).PlanAmount.Should().Be(29.90m);
        (await _db.SellerSubscriptionCharges.SingleAsync()).Amount.Should().Be(29.90m);
        (await _db.SellerSubscriptionChanges.CountAsync()).Should().Be(0);

        var audit = await _db.AuditLogs.SingleAsync();
        audit.UserId.Should().BeNull();
        audit.ActorUserId.Should().BeNull();
    }

    [Fact]
    public async Task UpdateAsync_UnknownPlan_ShouldReturnNullWithoutAudit()
    {
        var result = await _sut.UpdateAsync(Guid.NewGuid(), UpdateRequest("Fantasma", 10m), AdminUserId);

        result.Should().BeNull();
        (await _db.AuditLogs.CountAsync()).Should().Be(0);
    }

    private static UpdatePlanRequestDto UpdateRequest(string name, decimal monthlyAmount) => new()
    {
        Name = name,
        MonthlyAmount = monthlyAmount,
        Description = "Plano"
    };

    private Plan AddPlan(decimal amount, bool annualEnabled = false, int annualDiscountPercent = 0)
    {
        var plan = new Plan
        {
            Name = "Começar",
            Amount = amount,
            Description = "Plano",
            IsActive = true,
            MonthlyEnabled = true,
            AnnualEnabled = annualEnabled,
            AnnualDiscountPercent = annualDiscountPercent,
            Level = 1,
            BenefitsJson = "[]"
        };

        _db.Plans.Add(plan);
        return plan;
    }

    private SellerSubscription AddSubscription(
        Plan plan,
        decimal amount,
        SubscriptionBillingPeriod billingPeriod = SubscriptionBillingPeriod.Monthly,
        SellerSubscriptionBillingStatus status = SellerSubscriptionBillingStatus.Active,
        DateTime? endDateUtc = null,
        DateTime? trialEndsAtUtc = null)
    {
        var subscription = new SellerSubscription
        {
            StoreId = Guid.NewGuid(),
            SellerUserId = Guid.NewGuid(),
            PlanId = plan.Id,
            PlanName = plan.Name,
            PlanAmount = amount,
            PlanLevelSnapshot = plan.Level,
            BillingPeriod = billingPeriod,
            Status = status,
            StartDateUtc = DateTime.UtcNow.AddDays(-10),
            NextBillingDateUtc = DateTime.UtcNow.AddDays(20),
            EndDateUtc = endDateUtc,
            TrialEndsAtUtc = trialEndsAtUtc
        };

        _db.SellerSubscriptions.Add(subscription);
        return subscription;
    }

    private SellerSubscriptionCharge AddCharge(
        Plan plan,
        SellerSubscription subscription,
        decimal amount,
        SellerSubscriptionChargeStatus status)
    {
        var charge = new SellerSubscriptionCharge
        {
            SellerUserId = subscription.SellerUserId,
            StoreId = subscription.StoreId,
            SubscriptionId = subscription.Id,
            PlanId = plan.Id,
            PlanNameSnapshot = plan.Name,
            Amount = amount,
            BillingPeriod = subscription.BillingPeriod,
            Status = status,
            DueDateUtc = DateTime.UtcNow.AddDays(5),
            BillingPeriodStartUtc = DateTime.UtcNow.AddDays(-25),
            BillingPeriodEndUtc = DateTime.UtcNow.AddDays(5),
            IdempotencyKey = $"test:{Guid.NewGuid():N}"
        };

        _db.SellerSubscriptionCharges.Add(charge);
        return charge;
    }
}
