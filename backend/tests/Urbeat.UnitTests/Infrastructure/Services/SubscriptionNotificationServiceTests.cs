using FluentAssertions;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;
using Urbeat.Infrastructure.Services.Email;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// Job diário da assinatura: janela configurável de vencimento, criação idempotente da
/// cobrança do ciclo e e-mail de lembrete no máximo uma vez por cobrança.
/// </summary>
public sealed class SubscriptionNotificationServiceTests : IDisposable
{
    private const string ReminderSubjectPrefix = "Faltam";

    private readonly string _dbName = $"urbeat-subscription-notifications-{Guid.NewGuid():N}";
    private readonly ApplicationDbContext _db;
    private readonly Mock<INotificationService> _notifications = new();
    private readonly Mock<IEmailService> _email = new();
    private readonly Mock<ISystemParameterService> _parameters = new();
    private readonly Mock<UserManager<IdentityUser<Guid>>> _userManager = CreateUserManagerMock();

    public SubscriptionNotificationServiceTests()
    {
        _db = CreateDbContext();

        // Padrão do negócio: lembrete quando faltam até 5 dias (inclusive o dia do vencimento).
        _parameters
            .Setup(x => x.GetValueAsync("Subscription.DueSoonDays", It.IsAny<CancellationToken>()))
            .ReturnsAsync("5");
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task ProcessAsync_ShouldCreateCycleChargeAndRemind_WhenDueInsideWindow()
    {
        var seller = SeedScenario(dueInLocalDays: 4);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var charge = await _db.SellerSubscriptionCharges.SingleAsync();
        charge.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
        charge.DueDateUtc.Should().Be(seller.NextBillingDateUtc);
        charge.IdempotencyKey.Should().Be(
            $"subscription:{seller.SubscriptionId}:cycle:{SaoPauloCalendar.GetLocalDate(seller.NextBillingDateUtc):yyyy-MM-dd}");
        charge.ReminderEmailSentAtUtc.Should().NotBeNull();

        _email.Verify(x => x.SendAsync(
            "lojista@teste.com",
            It.IsAny<string>(),
            It.Is<string>(subject => subject.StartsWith(ReminderSubjectPrefix)),
            It.Is<string>(html => html.Contains(ToLocalLabel(seller.NextBillingDateUtc))
                && html.Contains("https://app.urbeat.test/app/mensalidade")),
            It.IsAny<string?>(),
            $"sub-reminder:{charge.Id}:{SaoPauloCalendar.GetLocalDate(charge.DueDateUtc):yyyyMMdd}",
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task ProcessAsync_ShouldUseSaoPauloLocalDay_ForReminderWindowAndLabel()
    {
        // 01:00 UTC equivale a 22:00 do dia anterior em São Paulo (UTC-3): o rótulo
        // e a contagem em dias precisam seguir o dia local, não o UTC.
        var dueDateUtc = SaoPauloCalendar.StartOfDayUtc(SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(4))
            .AddHours(-2);
        var seller = SeedScenario(dueDateUtc: dueDateUtc);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var localDueDate = SaoPauloCalendar.GetLocalDate(dueDateUtc);
        var expectedDays = localDueDate.DayNumber - SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).DayNumber;

        expectedDays.Should().Be(3);
        _email.Verify(x => x.SendAsync(
            It.IsAny<string>(),
            It.IsAny<string>(),
            $"Faltam {expectedDays} dias para vencer sua assinatura urbeat",
            It.Is<string>(html => html.Contains(localDueDate.ToString("dd/MM/yyyy"))),
            It.IsAny<string?>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task ProcessAsync_ShouldRespectConfiguredDueSoonDays()
    {
        // Vencimento em 7 dias: fora do padrão de 5, dentro da janela configurada de 10.
        _parameters
            .Setup(x => x.GetValueAsync("Subscription.DueSoonDays", It.IsAny<CancellationToken>()))
            .ReturnsAsync("10");
        var seller = SeedScenario(dueInLocalDays: 7);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        _email.Verify(x => x.SendAsync(
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.Is<string>(subject => subject.Contains("7 dias")),
            It.IsAny<string>(),
            It.IsAny<string?>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task ProcessAsync_ShouldNotSendReminderTwice_WhenChargeAlreadyReminded()
    {
        var seller = SeedScenario(dueInLocalDays: 4);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");
        _db.SellerSubscriptionCharges.Add(new SellerSubscriptionCharge
        {
            SellerUserId = seller.SellerUserId,
            StoreId = seller.StoreId,
            SubscriptionId = seller.SubscriptionId,
            PlanNameSnapshot = "Plano Pro",
            Amount = 99.90m,
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            Status = SellerSubscriptionChargeStatus.Pending,
            DueDateUtc = seller.NextBillingDateUtc,
            BillingPeriodStartUtc = seller.NextBillingDateUtc,
            BillingPeriodEndUtc = SubscriptionBillingCalculator.CalculatePeriodEndUtc(
                seller.NextBillingDateUtc, SubscriptionBillingPeriod.Monthly),
            IdempotencyKey = "subscription:seed:cycle",
            ReminderEmailSentAtUtc = DateTime.UtcNow.AddDays(-1)
        });
        await _db.SaveChangesAsync();

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(1);
        _email.Verify(x => x.SendAsync(
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string?>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task ProcessAsync_ShouldNotDuplicateCycleCharge_WhenRunRepeatedly()
    {
        var seller = SeedScenario(dueInLocalDays: 4);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");
        var sut = CreateSut();

        await sut.ProcessSellerSubscriptionNotificationsAsync();
        await sut.ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(1);
        // A segunda execução encontra a marca persistida e não repete o e-mail.
        _email.Verify(x => x.SendAsync(
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string?>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task ProcessAsync_ShouldSkipReminder_WhenSellerHasNoEmail()
    {
        var seller = SeedScenario(dueInLocalDays: 4);
        _userManager
            .Setup(x => x.FindByIdAsync(It.IsAny<string>()))
            .ReturnsAsync((IdentityUser<Guid>?)null);

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var charge = await _db.SellerSubscriptionCharges.SingleAsync();
        charge.ReminderEmailSentAtUtc.Should().BeNull();
        _email.Verify(x => x.SendAsync(
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string?>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Never);
    }

    /// <summary>
    /// Uma falha de e-mail não marca a cobrança: a próxima execução tenta de novo e o lojista
    /// ainda recebe o lembrete dentro da janela.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldRetryTheReminder_WhenTheFirstSendFails()
    {
        var seller = SeedScenario(dueInLocalDays: 4);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        _email
            .SetupSequence(x => x.SendAsync(
                It.IsAny<string>(),
                It.IsAny<string>(),
                It.IsAny<string>(),
                It.IsAny<string>(),
                It.IsAny<string?>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("SMTP fora do ar"))
            .ReturnsAsync("sub-reminder-message-id");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var afterFailure = await _db.SellerSubscriptionCharges.SingleAsync();
        afterFailure.ReminderEmailSentAtUtc.Should().BeNull();

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var afterRetry = await _db.SellerSubscriptionCharges.SingleAsync();
        afterRetry.ReminderEmailSentAtUtc.Should().NotBeNull();
        _email.Verify(x => x.SendAsync(
            "lojista@teste.com",
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string?>(),
            $"sub-reminder:{afterRetry.Id}:{SaoPauloCalendar.GetLocalDate(afterRetry.DueDateUtc):yyyyMMdd}",
            It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    /// <summary>
    /// Duas execuções em sequência, em contextos distintos, não reenviam o lembrete: a marca
    /// persistida é lida antes do envio. A concorrência real entre workers do Hangfire é barrada
    /// pelo <c>[DisableConcurrentExecution]</c> do job.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldSendOnlyOneReminder_WhenTwoInstancesRunThePass()
    {
        var seller = SeedScenario(dueInLocalDays: 4);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        using var second = CreateDbContext();
        await CreateSut(second).ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(1);
        _email.Verify(x => x.SendAsync(
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string?>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task ProcessAsync_ShouldNotCreateChargeOrRemind_WhenDueOutsideWindow()
    {
        var seller = SeedScenario(dueInLocalDays: 10);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(0);
        _email.Verify(x => x.SendAsync(
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string?>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task ProcessAsync_ShouldBlockTheStoreWithoutPausingIt_WhenSubscriptionBlocked()
    {
        var seller = SeedScenario(
            dueInLocalDays: 4,
            billingStatus: SellerSubscriptionBillingStatus.Blocked,
            subscriptionStatus: SellerSubscriptionBillingStatus.Blocked);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var store = await _db.Stores.SingleAsync();
        store.IsSubscriptionBlocked.Should().BeTrue();
        store.IsOpen.Should().BeTrue(
            "o bloqueio da assinatura não apaga a decisão de operação do lojista");
        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(0);
        _email.Verify(x => x.SendAsync(
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string?>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Never);
    }

    /// <summary>
    /// Vencimento no próprio dia local de hoje: a loja continua aberta e desbloqueada. Comparar o
    /// instante com o "agora" bloquearia a loja na virada do dia, antes de o lojista ter o dia
    /// inteiro para pagar.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldNotBlockTheStore_OnTheLocalDueDay()
    {
        var todayLocalStartUtc = SaoPauloCalendar.StartOfDayUtc(SaoPauloCalendar.GetLocalDate(DateTime.UtcNow));
        var seller = SeedScenario(dueDateUtc: todayLocalStartUtc);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var store = await _db.Stores.SingleAsync();
        store.IsSubscriptionBlocked.Should().BeFalse("o atraso só começa depois do fim do dia local");
        store.IsOpen.Should().BeTrue();
        _notifications.Verify(x => x.NotifySellerSubscriptionStatusAsync(
            seller.SellerUserId,
            It.IsAny<Guid>(),
            NotificationType.SubscriptionOverdue,
            It.IsAny<string>(),
            It.IsAny<CancellationToken>()), Times.Never);
    }

    /// <summary>
    /// Depois do fim do dia local do vencimento a loja é bloqueada, mas continua na operação que o
    /// lojista escolheu: bloquear só fecha a porta do bloqueio e não apaga <c>IsOpen</c>. Levantar o
    /// bloqueio é o que devolve a loja à operação.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldBlockTheStore_AfterTheLocalDueDay_WithoutChangingOperation()
    {
        var yesterdayLocalStartUtc = SaoPauloCalendar.StartOfDayUtc(
            SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(-1));
        var seller = SeedScenario(dueDateUtc: yesterdayLocalStartUtc);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var store = await _db.Stores.SingleAsync();
        store.IsSubscriptionBlocked.Should().BeTrue();
        store.IsOpen.Should().BeTrue();
        _notifications.Verify(x => x.NotifySellerSubscriptionStatusAsync(
            seller.SellerUserId,
            It.IsAny<Guid>(),
            NotificationType.SubscriptionOverdue,
            It.IsAny<string>(),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    /// <summary>
    /// Loja pausada pelo lojista antes do atraso continua pausada depois do bloqueio: o job não é
    /// dono do estado de operação em nenhuma direção.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldKeepTheSellerPausedStore_WhenSubscriptionBecomesOverdue()
    {
        var yesterdayLocalStartUtc = SaoPauloCalendar.StartOfDayUtc(
            SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(-1));
        var seller = SeedScenario(dueDateUtc: yesterdayLocalStartUtc, storeIsOpen: false);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var store = await _db.Stores.SingleAsync();
        store.IsSubscriptionBlocked.Should().BeTrue();
        store.IsOpen.Should().BeFalse("a pausa foi decisão do lojista e o bloqueio não a altera");
    }

    /// <summary>
    /// Assinatura regularizada sem pagamento pelo fluxo do Mercado Pago (ajuste administrativo):
    /// levantado o bloqueio, a loja volta a operar sozinha e os horários de funcionamento decidem
    /// se ela está aberta agora. Sem isso a loja ficaria bloqueada de fato e só o lojista a
    /// reabriria à mão — o mesmo defeito de ficar fechada para sempre.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldResumeTheStore_WhenTheBlockIsLifted()
    {
        var seller = SeedScenario(
            dueInLocalDays: 4,
            storeIsOpen: false,
            storeIsBlocked: true);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var store = await _db.Stores.SingleAsync();
        store.IsSubscriptionBlocked.Should().BeFalse();
        store.IsOpen.Should().BeTrue(
            "assinatura em dia devolve a loja à operação e os horários decidem quando ela abre");
    }

    /// <summary>
    /// O job nunca reabre uma loja que o lojista pausou sem que houvesse bloqueio para levantar:
    /// manter a loja pausada é a operação escolhida por ele, não uma pendência da assinatura.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldNotResumeTheSellerPausedStore_WhenThereIsNothingToUnblock()
    {
        var seller = SeedScenario(dueInLocalDays: 4, storeIsOpen: false);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var store = await _db.Stores.SingleAsync();
        store.IsSubscriptionBlocked.Should().BeFalse();
        store.IsOpen.Should().BeFalse("a pausa do lojista não é um bloqueio a ser levantado");
    }

    private SubscriptionNotificationService CreateSut(ApplicationDbContext? db = null) => new(
        db ?? _db,
        _notifications.Object,
        new EfUnitOfWork(db ?? _db),
        _email.Object,
        _parameters.Object,
        _userManager.Object,
        Options.Create(new EmailConfirmationOptions { FrontendBaseUrl = "https://app.urbeat.test/" }),
        NullLogger<SubscriptionNotificationService>.Instance);

    private ApplicationDbContext CreateDbContext() => new(
        new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(_dbName)
            .Options);

    private sealed record SeededSubscription(Guid SellerUserId, Guid StoreId, Guid SubscriptionId, DateTime NextBillingDateUtc);

    private SeededSubscription SeedScenario(
        int dueInLocalDays = 4,
        DateTime? dueDateUtc = null,
        SellerSubscriptionBillingStatus billingStatus = SellerSubscriptionBillingStatus.Active,
        SellerSubscriptionBillingStatus subscriptionStatus = SellerSubscriptionBillingStatus.Active,
        bool storeIsOpen = true,
        bool storeIsBlocked = false)
    {
        var sellerUserId = Guid.NewGuid();
        var storeId = Guid.NewGuid();
        var due = dueDateUtc
            ?? SaoPauloCalendar.StartOfDayUtc(SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(dueInLocalDays));

        _db.Stores.Add(new Store
        {
            OwnerUserId = sellerUserId,
            Name = "Loja Teste",
            Slug = $"loja-teste-{storeId:N}",
            IsOpen = storeIsOpen,
            IsSubscriptionBlocked = storeIsBlocked
        });

        var subscription = new SellerSubscription
        {
            StoreId = storeId,
            SellerUserId = sellerUserId,
            PlanName = "Plano Pro",
            PlanAmount = 99.90m,
            Status = subscriptionStatus,
            StartDateUtc = DateTime.UtcNow.AddMonths(-1),
            NextBillingDateUtc = due,
            BillingPeriod = SubscriptionBillingPeriod.Monthly
        };
        _db.SellerSubscriptions.Add(subscription);

        _db.SellerSubscriptionStatuses.Add(new SellerSubscriptionStatus
        {
            SellerUserId = sellerUserId,
            NextDueDateUtc = due,
            BillingStatus = billingStatus
        });

        _db.SaveChanges();

        return new SeededSubscription(sellerUserId, storeId, subscription.Id, due);
    }

    private void SeedSellerEmail(Guid sellerUserId, string email)
    {
        var user = new IdentityUser<Guid> { Id = sellerUserId, Email = email, UserName = email };
        _userManager.Setup(x => x.FindByIdAsync(sellerUserId.ToString())).ReturnsAsync(user);
    }

    private static string ToLocalLabel(DateTime utc) =>
        SaoPauloCalendar.GetLocalDate(utc).ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture);

    private static Mock<UserManager<IdentityUser<Guid>>> CreateUserManagerMock()
    {
        var storeMock = new Mock<IUserStore<IdentityUser<Guid>>>();
        return new Mock<UserManager<IdentityUser<Guid>>>(
            storeMock.Object, null!, null!, null!, null!, null!, null!, null!, null!);
    }
}
