using FluentAssertions;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using Moq;

namespace Urbeat.UnitTests.Infrastructure.Services;

public sealed class SellerSubscriptionStatusServiceTests : IDisposable
{
    private readonly ApplicationDbContext _db;
    private readonly SellerSubscriptionStatusService _sut;

    public SellerSubscriptionStatusServiceTests()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-subscription-status-{Guid.NewGuid()}")
            .Options;
        _db = new ApplicationDbContext(options);

        _sut = new SellerSubscriptionStatusService(
            _db,
            new EfUnitOfWork(_db),
            Mock.Of<IAsaasSubscriptionAdapter>(),
            Mock.Of<ISystemParameterService>());
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task ListMyChargeHistoryAsync_ShouldOrderByDueDateDescending()
    {
        var sellerUserId = Guid.NewGuid();
        await SeedCharge(sellerUserId, "charge-jul", new DateTime(2026, 7, 10, 0, 0, 0, DateTimeKind.Utc));
        await SeedCharge(sellerUserId, "charge-jun", new DateTime(2026, 6, 10, 0, 0, 0, DateTimeKind.Utc));
        await SeedCharge(sellerUserId, "charge-aug", new DateTime(2026, 8, 10, 0, 0, 0, DateTimeKind.Utc));

        var result = await _sut.ListMyChargeHistoryAsync(sellerUserId);

        result.Select(x => x.GatewayChargeId).Should().Equal("charge-aug", "charge-jul", "charge-jun");
    }

    [Fact]
    public async Task ListMyChargeHistoryAsync_ShouldMapSupersededChargeAsCancelled()
    {
        var sellerUserId = Guid.NewGuid();
        // Vencimento no passado: sem o mapeamento correto a linha seria exibida
        // como "Aguardando pagamento" e vencida, embora tenha sido substituída.
        await SeedDomainCharge(
            sellerUserId,
            new DateTime(2026, 6, 10, 0, 0, 0, DateTimeKind.Utc),
            SellerSubscriptionChargeStatus.Cancelled);

        var result = await _sut.ListMyChargeHistoryAsync(sellerUserId);

        result.Should().ContainSingle();
        result[0].GatewayStatus.Should().Be("cancelled");
        result[0].BillingStatus.Should().Be(SellerSubscriptionBillingStatus.Active);
        result[0].IsGatewayPending.Should().BeFalse();
    }

    [Fact]
    public async Task ListMyChargeHistoryAsync_ShouldKeepSellerIsolation()
    {
        var sellerA = Guid.NewGuid();
        var sellerB = Guid.NewGuid();
        await SeedCharge(sellerA, "charge-a", new DateTime(2026, 8, 10, 0, 0, 0, DateTimeKind.Utc));
        await SeedCharge(sellerB, "charge-b", new DateTime(2026, 8, 11, 0, 0, 0, DateTimeKind.Utc));

        var result = await _sut.ListMyChargeHistoryAsync(sellerA);

        result.Should().ContainSingle();
        result[0].GatewayChargeId.Should().Be("charge-a");
    }

    [Fact]
    public async Task ListMyChargeHistoryAsync_ShouldReturnBillingPeriod()
    {
        var sellerUserId = Guid.NewGuid();
        var start = new DateTime(2026, 8, 10, 0, 0, 0, DateTimeKind.Utc);
        var end = new DateTime(2026, 9, 10, 0, 0, 0, DateTimeKind.Utc);
        await SeedCharge(sellerUserId, "charge-period", start, billingPeriodStartUtc: start, billingPeriodEndUtc: end);

        var result = await _sut.ListMyChargeHistoryAsync(sellerUserId);

        result.Should().ContainSingle();
        result[0].BillingPeriodStartUtc.Should().Be(start);
        result[0].BillingPeriodEndUtc.Should().Be(end);
    }

    [Fact]
    public async Task ListMyChargeHistoryAsync_WithSameDueDate_ShouldOrderByCreatedAtUtcDescending()
    {
        var sellerUserId = Guid.NewGuid();
        var dueDateUtc = new DateTime(2026, 8, 10, 0, 0, 0, DateTimeKind.Utc);
        var older = new DateTime(2026, 8, 1, 10, 0, 0, DateTimeKind.Utc);
        var newer = new DateTime(2026, 8, 2, 10, 0, 0, DateTimeKind.Utc);

        await SeedCharge(sellerUserId, "charge-older", dueDateUtc, createdAtUtc: older);
        await SeedCharge(sellerUserId, "charge-newer", dueDateUtc, createdAtUtc: newer);

        var result = await _sut.ListMyChargeHistoryAsync(sellerUserId);

        result.Select(x => x.GatewayChargeId).Should().Equal("charge-newer", "charge-older");
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldExposeActiveTrialFromPlan()
    {
        var (sellerUserId, storeId, plan) = await SeedSubscriptionAsync(
            trialDays: 15,
            startUtc: DateTime.UtcNow.AddDays(-2));

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.HasSubscription.Should().BeTrue();
        result.StoreId.Should().Be(storeId);
        result.PlanId.Should().Be(plan.Id);
        result.TrialDays.Should().Be(15);
        result.IsTrialActive.Should().BeTrue();
        result.HasGatewaySubscription.Should().BeFalse();
        result.TrialEndsAtUtc.Should().BeCloseTo(DateTime.UtcNow.AddDays(13), TimeSpan.FromMinutes(1));
        result.NextChargeAmount.Should().Be(plan.Amount);
        result.LastChargeStatus.Should().Be("Periodo gratuito");
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldNotReportTrial_WhenPlanHasZeroTrialDays()
    {
        var (sellerUserId, _, plan) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow);

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.TrialDays.Should().Be(0);
        result.TrialEndsAtUtc.Should().BeNull();
        result.IsTrialActive.Should().BeFalse();
        result.LastChargeStatus.Should().Be("Aguardando pagamento");
        result.NextChargeAmount.Should().Be(plan.Amount);
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldNotReportTrial_WhenTrialHasExpired()
    {
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 15,
            startUtc: DateTime.UtcNow.AddDays(-30));

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.TrialEndsAtUtc.Should().BeCloseTo(DateTime.UtcNow.AddDays(-15), TimeSpan.FromMinutes(1));
        result.IsTrialActive.Should().BeFalse();
        result.LastChargeStatus.Should().Be("Aguardando pagamento");
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldNotReportTrial_WhenGatewayContractExists()
    {
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 15,
            startUtc: DateTime.UtcNow,
            gatewaySubscriptionId: "sub_existing");

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.HasGatewaySubscription.Should().BeTrue();
        result.IsTrialActive.Should().BeFalse();
        result.LastChargeStatus.Should().Be("Pago");
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldUseLocalNextBillingAsTrialEnd_WhenPlanIsMissing()
    {
        var sellerUserId = Guid.NewGuid();
        var store = new Store
        {
            OwnerUserId = sellerUserId,
            Name = "Loja Legada",
            Slug = $"loja-legada-{Guid.NewGuid():N}",
            PhoneNumber = "11999999999",
        };
        var nextBillingDateUtc = DateTime.UtcNow.AddDays(10);
        _db.Stores.Add(store);
        _db.SellerSubscriptions.Add(new SellerSubscription
        {
            StoreId = store.Id,
            SellerUserId = sellerUserId,
            PlanId = null,
            PlanName = BillingPlanSeeder.DefaultPlanName,
            PlanAmount = BillingPlanSeeder.DefaultPlanAmount,
            Status = SellerSubscriptionBillingStatus.Active,
            StartDateUtc = DateTime.UtcNow.AddDays(-1),
            NextBillingDateUtc = nextBillingDateUtc,
        });
        _db.SellerSubscriptionStatuses.Add(new SellerSubscriptionStatus
        {
            SellerUserId = sellerUserId,
            NextDueDateUtc = nextBillingDateUtc,
            BillingStatus = SellerSubscriptionBillingStatus.Active,
        });
        await _db.SaveChangesAsync();

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.IsTrialActive.Should().BeTrue();
        result.TrialDays.Should().BeNull();
        result.TrialEndsAtUtc.Should().Be(nextBillingDateUtc);
        result.LastChargeStatus.Should().Be("Periodo gratuito");
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldExposeStoreId_WhenSellerHasNoSubscription()
    {
        var sellerUserId = Guid.NewGuid();
        var store = new Store
        {
            OwnerUserId = sellerUserId,
            Name = "Loja Sem Assinatura",
            Slug = $"loja-sem-assinatura-{Guid.NewGuid():N}",
            PhoneNumber = "11999999999",
        };
        _db.Stores.Add(store);
        await _db.SaveChangesAsync();

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.HasSubscription.Should().BeFalse();
        result.StoreId.Should().Be(store.Id);
        result.IsTrialActive.Should().BeFalse();
        result.RegularizationMessage.Should().Contain("Contrate um plano");
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldReportExpiredTrial_WithZeroDaysRemaining()
    {
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 15,
            startUtc: DateTime.UtcNow.AddDays(-30));

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.IsTrialExpired.Should().BeTrue();
        result.TrialDaysRemaining.Should().Be(0);
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldCountTrialDaysRemainingInSaoPauloLocalDays()
    {
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 5,
            startUtc: DateTime.UtcNow);

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.IsTrialActive.Should().BeTrue();
        result.IsTrialExpired.Should().BeFalse();
        result.TrialDaysRemaining.Should().Be(5);
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldFlagDueSoon_WhenDueInsideConfiguredWindow()
    {
        var dueUtc = SaoPauloCalendar.StartOfDayUtc(
            SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(3));
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            nextBillingDateUtc: dueUtc);

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.IsTrialActive.Should().BeFalse();
        result.IsDueSoon.Should().BeTrue();
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldNotFlagDueSoon_WhenDueOutsideConfiguredWindow()
    {
        var dueUtc = SaoPauloCalendar.StartOfDayUtc(
            SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(10));
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            nextBillingDateUtc: dueUtc);

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.IsDueSoon.Should().BeFalse();
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldExposeOldestOpenChargeAsCurrent()
    {
        var dueUtc = SaoPauloCalendar.StartOfDayUtc(
            SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(2));
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            nextBillingDateUtc: dueUtc);

        var oldestOpen = await SeedDomainCharge(
            sellerUserId, dueUtc, SellerSubscriptionChargeStatus.AwaitingGateway);
        await SeedDomainCharge(sellerUserId, dueUtc.AddDays(1), SellerSubscriptionChargeStatus.Pending);
        await SeedDomainCharge(sellerUserId, dueUtc.AddDays(5), SellerSubscriptionChargeStatus.Paid);

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.HasPendingGatewayCharge.Should().BeTrue();
        result.CurrentCharge.Should().NotBeNull();
        result.CurrentCharge!.ChargeId.Should().Be(oldestOpen.Id);
        result.CurrentCharge.IsPayable.Should().BeTrue();
        result.CurrentCharge.StatusLabel.Should().Be("Aguardando pagamento");
        result.CurrentCharge.DueDateLabel.Should().Be(
            SaoPauloCalendar.GetLocalDate(oldestOpen.DueDateUtc).ToString("dd/MM/yyyy"));
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldLabelAnnualPeriod()
    {
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            billingPeriod: SubscriptionBillingPeriod.Annual);

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.BillingPeriod.Should().Be(SubscriptionBillingPeriod.Annual);
        result.BillingPeriodLabel.Should().Be("Anual");
    }

    [Fact]
    public async Task GetMySubscriptionAsync_ShouldExposeThePreferredDueDay()
    {
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            preferredDueDay: 12);

        var result = await _sut.GetMySubscriptionAsync(sellerUserId);

        result.PreferredDueDay.Should().Be(12);
    }

    [Fact]
    public async Task UpdateMyDueDayAsync_ShouldMoveAFutureOpenChargeToThePreferredDay()
    {
        var todayLocal = SaoPauloCalendar.GetLocalDate(DateTime.UtcNow);
        var originalDueUtc = SaoPauloCalendar.StartOfDayUtc(todayLocal.AddDays(10));
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            nextBillingDateUtc: originalDueUtc);
        var charge = await SeedDomainCharge(
            sellerUserId, originalDueUtc, SellerSubscriptionChargeStatus.AwaitingGateway);

        var result = await _sut.UpdateMyDueDayAsync(sellerUserId, 15);

        var expectedLocal = NextOccurrence(todayLocal, 15);
        result.Outcome.Should().Be(SellerDueDayUpdateOutcome.Updated);
        result.ChargeMoved.Should().BeTrue();
        result.PreviousDueDateUtc.Should().Be(originalDueUtc);
        result.DueDateUtc.Should().Be(SaoPauloCalendar.StartOfDayUtc(expectedLocal));

        var persistedCharge = await _db.SellerSubscriptionCharges.SingleAsync(x => x.Id == charge.Id);
        persistedCharge.DueDateUtc.Should().Be(SaoPauloCalendar.StartOfDayUtc(expectedLocal));

        var persistedStatus = await _db.SellerSubscriptionStatuses
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedStatus.NextDueDateUtc.Should().Be(SaoPauloCalendar.StartOfDayUtc(expectedLocal));

        var persistedSubscription = await _db.SellerSubscriptions
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedSubscription.PreferredDueDay.Should().Be(15);
        persistedSubscription.NextBillingDateUtc.Should().Be(SaoPauloCalendar.StartOfDayUtc(expectedLocal));
    }

    [Fact]
    public async Task UpdateMyDueDayAsync_ShouldKeepAnOverdueChargeOnItsOriginalDate()
    {
        var todayLocal = SaoPauloCalendar.GetLocalDate(DateTime.UtcNow);
        var overdueUtc = SaoPauloCalendar.StartOfDayUtc(todayLocal.AddDays(-3));
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            nextBillingDateUtc: overdueUtc);
        var charge = await SeedDomainCharge(
            sellerUserId, overdueUtc, SellerSubscriptionChargeStatus.AwaitingGateway);

        var result = await _sut.UpdateMyDueDayAsync(sellerUserId, 15);

        result.Outcome.Should().Be(SellerDueDayUpdateOutcome.Updated);
        result.ChargeMoved.Should().BeFalse();
        result.DueDateUtc.Should().Be(overdueUtc);

        var persistedCharge = await _db.SellerSubscriptionCharges.SingleAsync(x => x.Id == charge.Id);
        persistedCharge.DueDateUtc.Should().Be(overdueUtc);

        var persistedSubscription = await _db.SellerSubscriptions
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedSubscription.PreferredDueDay.Should().Be(15);
    }

    [Fact]
    public async Task UpdateMyDueDayAsync_ShouldMoveTheNextBillingDate_WhenThereIsNoOpenCharge()
    {
        var todayLocal = SaoPauloCalendar.GetLocalDate(DateTime.UtcNow);
        var originalDueUtc = SaoPauloCalendar.StartOfDayUtc(todayLocal.AddDays(10));
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            nextBillingDateUtc: originalDueUtc);

        var result = await _sut.UpdateMyDueDayAsync(sellerUserId, 15);

        // Sem cobrança em aberto não há o que mover, mas o vencimento exibido seguiria no dia
        // antigo — precisa acompanhar a preferência do lojista.
        var expectedLocal = NextOccurrence(todayLocal, 15);
        var expectedUtc = SaoPauloCalendar.StartOfDayUtc(expectedLocal);
        result.Outcome.Should().Be(SellerDueDayUpdateOutcome.Updated);
        result.ChargeMoved.Should().BeFalse();

        var persistedSubscription = await _db.SellerSubscriptions
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedSubscription.NextBillingDateUtc.Should().Be(expectedUtc);

        var persistedStatus = await _db.SellerSubscriptionStatuses
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedStatus.NextDueDateUtc.Should().Be(expectedUtc);
    }

    [Fact]
    public async Task UpdateMyDueDayAsync_ShouldKeepAnOverdueNextBillingDateWhereItIs()
    {
        var todayLocal = SaoPauloCalendar.GetLocalDate(DateTime.UtcNow);
        var overdueUtc = SaoPauloCalendar.StartOfDayUtc(todayLocal.AddDays(-3));
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            nextBillingDateUtc: overdueUtc);

        await _sut.UpdateMyDueDayAsync(sellerUserId, 15);

        // Regra "vencida fica": a fatura atrasada não muda de data por causa da preferência.
        var persistedSubscription = await _db.SellerSubscriptions
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedSubscription.PreferredDueDay.Should().Be(15);
        persistedSubscription.NextBillingDateUtc.Should().Be(overdueUtc);

        var persistedStatus = await _db.SellerSubscriptionStatuses
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedStatus.NextDueDateUtc.Should().Be(overdueUtc);
    }

    [Fact]
    public async Task UpsertAsync_ShouldMoveTheSubscriptionBillingDateWithTheStatus()
    {
        var originalUtc = SaoPauloCalendar.StartOfDayUtc(
            SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(10));
        var newDueUtc = SaoPauloCalendar.StartOfDayUtc(
            SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(3));
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            nextBillingDateUtc: originalUtc);

        await _sut.UpsertAsync(new UpsertSellerSubscriptionStatusRequestDto
        {
            SellerUserId = sellerUserId,
            NextDueDateUtc = newDueUtc,
            BillingStatus = SellerSubscriptionBillingStatus.Active,
        });

        // A régua lê o status e o e-mail lê a assinatura: divergir as duas datas faz o
        // aviso de atraso ser criado com um vencimento e o e-mail sair com outro (ou não sair).
        var persistedStatus = await _db.SellerSubscriptionStatuses
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedStatus.NextDueDateUtc.Should().Be(newDueUtc);

        var persistedSubscription = await _db.SellerSubscriptions
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedSubscription.NextBillingDateUtc.Should().Be(newDueUtc);
    }

    [Fact]
    public async Task UpsertAsync_ShouldCreateTheStatusOnly_WhenTheSellerHasNoSubscription()
    {
        var sellerUserId = Guid.NewGuid();
        var dueUtc = SaoPauloCalendar.StartOfDayUtc(SaoPauloCalendar.GetLocalDate(DateTime.UtcNow));

        await _sut.UpsertAsync(new UpsertSellerSubscriptionStatusRequestDto
        {
            SellerUserId = sellerUserId,
            NextDueDateUtc = dueUtc,
            BillingStatus = SellerSubscriptionBillingStatus.Active,
        });

        var persistedStatus = await _db.SellerSubscriptionStatuses
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedStatus.NextDueDateUtc.Should().Be(dueUtc);

        (await _db.SellerSubscriptions.AnyAsync(x => x.SellerUserId == sellerUserId))
            .Should().BeFalse();
    }

    [Fact]
    public async Task UpdateMyDueDayAsync_ShouldReturnPaymentInProgress_WhenTheOpenChargeHasAGatewayPayment()
    {
        var todayLocal = SaoPauloCalendar.GetLocalDate(DateTime.UtcNow);
        var futureDueUtc = SaoPauloCalendar.StartOfDayUtc(todayLocal.AddDays(10));
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30),
            nextBillingDateUtc: futureDueUtc);
        var charge = await SeedDomainCharge(
            sellerUserId, futureDueUtc, SellerSubscriptionChargeStatus.Pending);
        charge.GatewayPaymentId = "mp-payment-in-progress";
        await _db.SaveChangesAsync();

        var result = await _sut.UpdateMyDueDayAsync(sellerUserId, 15);

        result.Outcome.Should().Be(SellerDueDayUpdateOutcome.PaymentInProgress);

        var persistedCharge = await _db.SellerSubscriptionCharges.SingleAsync(x => x.Id == charge.Id);
        persistedCharge.DueDateUtc.Should().Be(futureDueUtc);

        var persistedSubscription = await _db.SellerSubscriptions
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedSubscription.PreferredDueDay.Should().BeNull();
    }

    [Theory]
    [InlineData(0)]
    [InlineData(29)]
    [InlineData(31)]
    public async Task UpdateMyDueDayAsync_ShouldRejectDaysOutsideOneToTwentyEight(int preferredDueDay)
    {
        var (sellerUserId, _, _) = await SeedSubscriptionAsync(
            trialDays: 0,
            startUtc: DateTime.UtcNow.AddDays(-30));

        var result = await _sut.UpdateMyDueDayAsync(sellerUserId, preferredDueDay);

        result.Outcome.Should().Be(SellerDueDayUpdateOutcome.InvalidDueDay);

        var persistedSubscription = await _db.SellerSubscriptions
            .SingleAsync(x => x.SellerUserId == sellerUserId);
        persistedSubscription.PreferredDueDay.Should().BeNull();
    }

    [Fact]
    public async Task UpdateMyDueDayAsync_ShouldReturnSubscriptionNotFound_WhenTheSellerHasNoSubscription()
    {
        var result = await _sut.UpdateMyDueDayAsync(Guid.NewGuid(), 10);

        result.Outcome.Should().Be(SellerDueDayUpdateOutcome.SubscriptionNotFound);
    }

    private static DateOnly NextOccurrence(DateOnly today, int day)
    {
        var candidate = new DateOnly(today.Year, today.Month, day);
        return candidate < today ? candidate.AddMonths(1) : candidate;
    }

    private async Task<(Guid SellerUserId, Guid StoreId, Plan Plan)> SeedSubscriptionAsync(
        int trialDays,
        DateTime startUtc,
        string gatewaySubscriptionId = "",
        DateTime? nextBillingDateUtc = null,
        SubscriptionBillingPeriod billingPeriod = SubscriptionBillingPeriod.Monthly,
        int? preferredDueDay = null)
    {
        var sellerUserId = Guid.NewGuid();
        var store = new Store
        {
            OwnerUserId = sellerUserId,
            Name = "Loja Assinatura",
            Slug = $"loja-assinatura-{Guid.NewGuid():N}",
            PhoneNumber = "11999999999",
        };
        var plan = new Plan
        {
            Name = $"Plano {Guid.NewGuid():N}",
            Amount = 49.90m,
            Description = "Plano de teste",
            IsActive = true,
            TrialDays = trialDays,
        };

        _db.Stores.Add(store);
        _db.Plans.Add(plan);

        var nextBilling = nextBillingDateUtc ?? startUtc.AddDays(trialDays > 0 ? trialDays : 30);
        _db.SellerSubscriptions.Add(new SellerSubscription
        {
            StoreId = store.Id,
            SellerUserId = sellerUserId,
            PlanId = plan.Id,
            PlanName = plan.Name,
            PlanAmount = plan.Amount,
            Status = SellerSubscriptionBillingStatus.Active,
            StartDateUtc = startUtc,
            NextBillingDateUtc = nextBilling,
            BillingPeriod = billingPeriod,
            PreferredDueDay = preferredDueDay,
            GatewayCustomerId = string.IsNullOrWhiteSpace(gatewaySubscriptionId) ? string.Empty : "cus_existing",
            GatewaySubscriptionId = gatewaySubscriptionId,
        });
        _db.SellerSubscriptionStatuses.Add(new SellerSubscriptionStatus
        {
            SellerUserId = sellerUserId,
            NextDueDateUtc = nextBilling,
            BillingStatus = SellerSubscriptionBillingStatus.Active,
        });

        await _db.SaveChangesAsync();
        return (sellerUserId, store.Id, plan);
    }

    private async Task<SellerSubscriptionCharge> SeedDomainCharge(
        Guid sellerUserId,
        DateTime dueDateUtc,
        SellerSubscriptionChargeStatus status)
    {
        var charge = new SellerSubscriptionCharge
        {
            SellerUserId = sellerUserId,
            StoreId = Guid.NewGuid(),
            PlanNameSnapshot = "Plano Pro",
            Amount = 49.90m,
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            Status = status,
            DueDateUtc = dueDateUtc,
            BillingPeriodStartUtc = dueDateUtc,
            BillingPeriodEndUtc = SubscriptionBillingCalculator.CalculatePeriodEndUtc(
                dueDateUtc, SubscriptionBillingPeriod.Monthly),
            IdempotencyKey = $"seed:{Guid.NewGuid():N}"
        };

        _db.SellerSubscriptionCharges.Add(charge);
        await _db.SaveChangesAsync();
        return charge;
    }

    private async Task SeedCharge(
        Guid sellerUserId,
        string gatewayChargeId,
        DateTime dueDateUtc,
        DateTime? billingPeriodStartUtc = null,
        DateTime? billingPeriodEndUtc = null,
        DateTime? createdAtUtc = null)
    {
        var charge = new SellerSubscriptionChargeHistory
        {
            SellerUserId = sellerUserId,
            GatewayChargeId = gatewayChargeId,
            GatewayStatus = "RECEIVED",
            BillingStatus = SellerSubscriptionBillingStatus.Active,
            DueDateUtc = dueDateUtc,
            Amount = 49.90m,
            RawPayload = "{}",
            BillingPeriodStartUtc = billingPeriodStartUtc,
            BillingPeriodEndUtc = billingPeriodEndUtc
        };

        if (createdAtUtc is not null)
        {
            typeof(BaseEntity)
                .GetProperty(nameof(BaseEntity.CreatedAtUtc))!
                .SetValue(charge, createdAtUtc.Value);
        }

        _db.SellerSubscriptionChargeHistories.Add(charge);
        await _db.SaveChangesAsync();
    }
}
