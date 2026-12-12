using FluentAssertions;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Subscriptions;
using Urbeat.Application.SystemParameters;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;
using Urbeat.Infrastructure.Services.Email;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// Régua diária da assinatura: marcos de aviso configurados (padrão 10, 5, 2 e 1 dia antes),
/// tolerância após o vencimento com a loja ativa, bloqueio só depois da tolerância, canal de
/// envio global (sininho, e-mail ou ambos) e e-mail uma vez por aviso emitido — cada marco,
/// cada dia de atraso e o bloqueio têm o próprio e-mail. A linha de
/// <c>SellerInboxItem</c> é a marca de idempotência do envio.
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

        _parameters
            .Setup(x => x.GetValueAsync(SystemParameterCatalog.SubscriptionWarningDaysKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync("10,5,2,1");
        _parameters
            .Setup(x => x.GetValueAsync(SystemParameterCatalog.SubscriptionGraceDaysKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync("5");
        _parameters
            .Setup(x => x.GetValueAsync(SystemParameterCatalog.SubscriptionDefaultChannelKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync("Both");
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task ProcessAsync_ShouldCreateCycleChargeAndRemind_WhenDueInsideWindow()
    {
        var seller = SeedScenario(dueInLocalDays: 5);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var charge = await _db.SellerSubscriptionCharges.SingleAsync();
        charge.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
        charge.DueDateUtc.Should().Be(seller.NextBillingDateUtc);
        charge.IdempotencyKey.Should().Be(
            $"subscription:{seller.SubscriptionId}:cycle:{SaoPauloCalendar.GetLocalDate(seller.NextBillingDateUtc):yyyy-MM-dd}");

        var notice = await _db.SellerInboxItems.SingleAsync();
        notice.EmailSentAtUtc.Should().NotBeNull("o aviso do marco foi entregue por e-mail");

        _email.Verify(x => x.SendAsync(
            "lojista@teste.com",
            It.IsAny<string>(),
            It.Is<string>(subject => subject.StartsWith(ReminderSubjectPrefix)),
            It.Is<string>(html => html.Contains(ToLocalLabel(seller.NextBillingDateUtc))
                && html.Contains("https://app.urbeat.test/app/mensalidade")),
            It.IsAny<string?>(),
            $"sub-notice-{notice.Id:N}",
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task ProcessAsync_ShouldUseSaoPauloLocalDay_ForReminderWindowAndLabel()
    {
        // 22:00 de São Paulo do dia local D é 01:00 UTC do dia D+1: o rótulo, a contagem em
        // dias e o marco atingido precisam seguir o dia local, não o UTC.
        var dueDateUtc = SaoPauloCalendar.StartOfDayUtc(SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).AddDays(5))
            .AddHours(22);
        var seller = SeedScenario(dueDateUtc: dueDateUtc);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var localDueDate = SaoPauloCalendar.GetLocalDate(dueDateUtc);
        var expectedDays = localDueDate.DayNumber - SaoPauloCalendar.GetLocalDate(DateTime.UtcNow).DayNumber;

        expectedDays.Should().Be(5);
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
    public async Task ProcessAsync_ShouldUseConfiguredWarningDays_AsTheChargeWindow()
    {
        _parameters
            .Setup(x => x.GetValueAsync(SystemParameterCatalog.SubscriptionWarningDaysKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync("20");
        var seller = SeedScenario(dueInLocalDays: 15);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        // O maior marco (20) abre a janela da cobrança; 15 dias não é marco e não gera aviso.
        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(1);
        (await _db.SellerInboxItems.CountAsync()).Should().Be(0);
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
    /// O e-mail é único por aviso emitido, não por ciclo: o marco já avisado por e-mail não
    /// impede o próximo marco do mesmo ciclo de ser enviado.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldSendAnEmailForEachMilestone_NotOncePerCycle()
    {
        var seller = SeedScenario(dueInLocalDays: 5);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");
        var dueLocal = SaoPauloCalendar.GetLocalDate(seller.NextBillingDateUtc);
        _db.SellerInboxItems.Add(new SellerInboxItem
        {
            RecipientUserId = seller.SellerUserId,
            StoreId = seller.StoreId,
            Kind = SellerInboxItemKind.Billing,
            Channel = NotificationChannel.Both,
            Title = "Sua fatura vence em 10 dias",
            Message = "Aviso do marco anterior.",
            OccurrenceKey = $"billing:{seller.SubscriptionId}:cycle:{dueLocal:yyyy-MM-dd}:d10",
            EmailSentAtUtc = DateTime.UtcNow.AddDays(-5)
        });
        await _db.SaveChangesAsync();

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var milestone = await _db.SellerInboxItems.SingleAsync(x => x.OccurrenceKey.EndsWith(":d5"));
        milestone.EmailSentAtUtc.Should().NotBeNull("o marco do dia ainda não tinha e-mail");
        _email.Verify(x => x.SendAsync(
            "lojista@teste.com",
            It.IsAny<string>(),
            "Faltam 5 dias para vencer sua assinatura urbeat",
            It.IsAny<string>(),
            It.IsAny<string?>(),
            $"sub-notice-{milestone.Id:N}",
            It.IsAny<CancellationToken>()), Times.Once);
    }

    /// <summary>
    /// O mesmo marco, já entregue por e-mail, nunca é reenviado: a linha do sininho carrega a
    /// marca de <c>EmailSentAtUtc</c> que substitui o antigo carimbo por cobrança.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldNotResendTheEmailForTheSameMilestone()
    {
        var seller = SeedScenario(dueInLocalDays: 5);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");
        var dueLocal = SaoPauloCalendar.GetLocalDate(seller.NextBillingDateUtc);
        _db.SellerInboxItems.Add(new SellerInboxItem
        {
            RecipientUserId = seller.SellerUserId,
            StoreId = seller.StoreId,
            Kind = SellerInboxItemKind.Billing,
            Channel = NotificationChannel.Both,
            Title = "Sua fatura vence em 5 dias",
            Message = "Aviso já enviado.",
            OccurrenceKey = $"billing:{seller.SubscriptionId}:cycle:{dueLocal:yyyy-MM-dd}:d5",
            EmailSentAtUtc = DateTime.UtcNow.AddHours(-2)
        });
        await _db.SaveChangesAsync();

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerInboxItems.CountAsync()).Should().Be(1);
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
        var seller = SeedScenario(dueInLocalDays: 5);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");
        var sut = CreateSut();

        await sut.ProcessSellerSubscriptionNotificationsAsync();
        await sut.ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(1);
        // A segunda execução encontra a marca persistida no aviso e não repete o e-mail.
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
        var seller = SeedScenario(dueInLocalDays: 5);
        _userManager
            .Setup(x => x.FindByIdAsync(It.IsAny<string>()))
            .ReturnsAsync((IdentityUser<Guid>?)null);

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var notice = await _db.SellerInboxItems.SingleAsync();
        notice.EmailSentAtUtc.Should().BeNull("sem endereço o aviso fica pendente, não marcado");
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
    /// Uma falha de e-mail não marca o aviso: a próxima execução tenta de novo e o lojista
    /// ainda recebe o lembrete dentro da janela.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldRetryTheReminder_WhenTheFirstSendFails()
    {
        var seller = SeedScenario(dueInLocalDays: 5);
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
            .ReturnsAsync("sub-notice-message-id");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var afterFailure = await _db.SellerInboxItems.SingleAsync();
        afterFailure.EmailSentAtUtc.Should().BeNull();

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var afterRetry = await _db.SellerInboxItems.SingleAsync();
        afterRetry.Id.Should().Be(afterFailure.Id);
        afterRetry.EmailSentAtUtc.Should().NotBeNull();
        _email.Verify(x => x.SendAsync(
            "lojista@teste.com",
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string?>(),
            $"sub-notice-{afterRetry.Id:N}",
            It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    /// <summary>
    /// O marco só é procurado no dia exato em que o vencimento está a <c>n</c> dias. Se o SMTP
    /// falhar nesse dia, o aviso fica no banco sem marca de envio e a passagem seguinte — já
    /// fora de marco — precisa reencontrá-lo, em vez de deixar o lojista sem o lembrete.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldRetryTheLastDaysUnsentNotice_OnALaterDay()
    {
        var seller = SeedScenario(dueInLocalDays: 4);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        var dueLocal = SaoPauloCalendar.GetLocalDate(seller.NextBillingDateUtc);
        var staleNotice = new SellerInboxItem
        {
            RecipientUserId = seller.SellerUserId,
            StoreId = seller.StoreId,
            Kind = SellerInboxItemKind.Billing,
            Channel = NotificationChannel.Both,
            Title = "Sua fatura vence em 5 dias",
            Message = "Sua fatura vence em breve.",
            LinkUrl = "https://app.urbeat.test/app/mensalidade",
            OccurrenceKey = $"billing:{seller.SubscriptionId}:cycle:{dueLocal:yyyy-MM-dd}:d5"
        };
        _db.SellerInboxItems.Add(staleNotice);
        _db.SaveChanges();

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerInboxItems.CountAsync()).Should().Be(1, "o dia atual não é marco: nenhum aviso novo");
        var afterRetry = await _db.SellerInboxItems.SingleAsync();
        afterRetry.Id.Should().Be(staleNotice.Id);
        afterRetry.EmailSentAtUtc.Should().NotBeNull();
        _email.Verify(x => x.SendAsync(
            "lojista@teste.com",
            It.IsAny<string>(),
            "Faltam 4 dias para vencer sua assinatura urbeat",
            It.IsAny<string>(),
            It.IsAny<string?>(),
            $"sub-notice-{staleNotice.Id:N}",
            It.IsAny<CancellationToken>()), Times.Once);
    }

    /// <summary>
    /// A retentativa tem janela: um aviso antigo e sem marca não pode voltar a ser enviado
    /// indefinidamente a cada passagem.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldNotRetryUnsentNotice_OlderThanTheRetryWindow()
    {
        var seller = SeedScenario(dueInLocalDays: 4);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        var dueLocal = SaoPauloCalendar.GetLocalDate(seller.NextBillingDateUtc);
        var staleNotice = new SellerInboxItem
        {
            RecipientUserId = seller.SellerUserId,
            StoreId = seller.StoreId,
            Kind = SellerInboxItemKind.Billing,
            Channel = NotificationChannel.Both,
            Title = "Sua fatura vence em 5 dias",
            Message = "Sua fatura vence em breve.",
            OccurrenceKey = $"billing:{seller.SubscriptionId}:cycle:{dueLocal:yyyy-MM-dd}:d5"
        };
        _db.SellerInboxItems.Add(staleNotice);
        _db.Entry(staleNotice).Property(nameof(BaseEntity.CreatedAtUtc)).CurrentValue = DateTime.UtcNow.AddHours(-49);
        _db.SaveChanges();

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var afterPass = await _db.SellerInboxItems.SingleAsync();
        afterPass.EmailSentAtUtc.Should().BeNull();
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
    /// A retentativa não pode ressuscitar o marco de um ciclo já pago: com o vencimento novo a
    /// 30 dias, o aviso antigo de 5 dias seria enviado como se o ciclo atual estivesse no marco.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldNotEmailTheRetriedMilestone_WhenTheCycleAlreadyAdvanced()
    {
        var seller = SeedScenario(dueInLocalDays: 30);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        var previousDueLocal = SaoPauloCalendar.GetLocalDate(seller.NextBillingDateUtc).AddDays(-30);
        _db.SellerInboxItems.Add(new SellerInboxItem
        {
            RecipientUserId = seller.SellerUserId,
            StoreId = seller.StoreId,
            Kind = SellerInboxItemKind.Billing,
            Channel = NotificationChannel.Both,
            Title = "Sua fatura vence em 5 dias",
            Message = "Sua fatura vence em breve.",
            OccurrenceKey = $"billing:{seller.SubscriptionId}:cycle:{previousDueLocal:yyyy-MM-dd}:d5"
        });
        _db.SaveChanges();

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerInboxItems.SingleAsync()).EmailSentAtUtc.Should().BeNull();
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
    /// O aviso de bloqueio só vale enquanto a assinatura continua bloqueada; regularizada, a
    /// linha antiga sem marca não pode voltar como e-mail dizendo que a loja foi bloqueada.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldNotEmailTheRetriedBlockedNotice_WhenTheSubscriptionIsNoLongerBlocked()
    {
        var seller = SeedScenario(dueInLocalDays: 30);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        var previousDueLocal = SaoPauloCalendar.GetLocalDate(seller.NextBillingDateUtc).AddDays(-30);
        _db.SellerInboxItems.Add(new SellerInboxItem
        {
            RecipientUserId = seller.SellerUserId,
            StoreId = seller.StoreId,
            Kind = SellerInboxItemKind.Billing,
            Channel = NotificationChannel.Both,
            Title = "Sua loja foi bloqueada por falta de pagamento",
            Message = "Regularize a assinatura.",
            OccurrenceKey = $"billing:{seller.SubscriptionId}:cycle:{previousDueLocal:yyyy-MM-dd}:blocked"
        });
        _db.SaveChanges();

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerInboxItems.SingleAsync()).EmailSentAtUtc.Should().BeNull();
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
    /// Duas execuções em sequência, em contextos distintos, não reenviam o lembrete: a marca
    /// persistida é lida antes do envio. A concorrência real entre workers do Hangfire é barrada
    /// pelo <c>[DisableConcurrentExecution]</c> do job.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldSendOnlyOneReminder_WhenTwoInstancesRunThePass()
    {
        var seller = SeedScenario(dueInLocalDays: 5);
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
        // 15 dias: fora do maior marco padrão (10).
        var seller = SeedScenario(dueInLocalDays: 15);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerSubscriptionCharges.CountAsync()).Should().Be(0);
        (await _db.SellerInboxItems.CountAsync()).Should().Be(0);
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

        var notice = await _db.SellerInboxItems.SingleAsync(x => x.OccurrenceKey.EndsWith(":blocked"));
        notice.EmailSentAtUtc.Should().NotBeNull("o bloqueio também é comunicado por e-mail");
        _email.Verify(x => x.SendAsync(
            "lojista@teste.com",
            It.IsAny<string>(),
            "Sua loja foi bloqueada por falta de pagamento",
            It.IsAny<string>(),
            It.IsAny<string?>(),
            $"sub-notice-{notice.Id:N}",
            It.IsAny<CancellationToken>()), Times.Once);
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
        (await _db.SellerInboxItems.CountAsync(x => x.Title.Contains("atraso"))).Should().Be(0);
    }

    /// <summary>
    /// Dentro da tolerância a loja segue operando e o lojista recebe o aviso de atraso no
    /// sininho — o bloqueio só chega depois de esgotados os dias de tolerância.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldKeepTheStoreActiveAndWarn_WhileInGrace()
    {
        var seller = SeedScenario(dueInLocalDays: -3);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var store = await _db.Stores.SingleAsync();
        store.IsSubscriptionBlocked.Should().BeFalse("tolerância de 5 dias mantém a loja ativa");
        store.IsOpen.Should().BeTrue();

        var item = await _db.SellerInboxItems.SingleAsync();
        item.Kind.Should().Be(SellerInboxItemKind.Billing);
        item.Title.Should().Contain("atraso");

        (await _db.SellerSubscriptionStatuses.SingleAsync()).BillingStatus
            .Should().NotBe(SellerSubscriptionBillingStatus.Blocked);
    }

    /// <summary>
    /// Passados os dias de tolerância (vencimento há grace+1 dias), a loja é bloqueada e o status
    /// é persistido como <c>Blocked</c> até a conciliação do pagamento. Bloquear não altera a
    /// operação escolhida pelo lojista.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldBlockTheStoreAndPersistStatus_OnceGraceEnds()
    {
        var seller = SeedScenario(dueInLocalDays: -6);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var store = await _db.Stores.SingleAsync();
        store.IsSubscriptionBlocked.Should().BeTrue();
        store.IsOpen.Should().BeTrue();

        var status = await _db.SellerSubscriptionStatuses.SingleAsync();
        status.BillingStatus.Should().Be(SellerSubscriptionBillingStatus.Blocked);

        var item = await _db.SellerInboxItems.SingleAsync();
        item.Title.Should().Contain("bloqueada");
        item.OccurrenceKey.Should().Contain(":blocked");
    }

    /// <summary>
    /// Loja pausada pelo lojista antes do atraso continua pausada depois do bloqueio: o job não é
    /// dono do estado de operação em nenhuma direção.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldKeepTheSellerPausedStore_WhenSubscriptionBecomesOverdue()
    {
        var seller = SeedScenario(dueInLocalDays: -6, storeIsOpen: false);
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

    [Fact]
    public async Task ProcessAsync_ShouldCreateInboxNoticeOnTheWarningMilestoneDay()
    {
        var seller = SeedScenario(dueInLocalDays: 5);

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var item = await _db.SellerInboxItems.SingleAsync();
        item.RecipientUserId.Should().Be(seller.SellerUserId);
        item.StoreId.Should().Be(seller.StoreId);
        item.Kind.Should().Be(SellerInboxItemKind.Billing);
        item.Channel.Should().Be(NotificationChannel.Both);
        item.IsRead.Should().BeFalse();
        item.Title.Should().Contain("5 dias");
        item.OccurrenceKey.Should().Be(
            $"billing:{seller.SubscriptionId}:cycle:{SaoPauloCalendar.GetLocalDate(seller.NextBillingDateUtc):yyyy-MM-dd}:d5");
        item.LinkUrl.Should().Be("https://app.urbeat.test/app/mensalidade");
    }

    /// <summary>
    /// A véspera do vencimento é o aviso mais urgente da régua, com o texto pedido pelo produto.
    /// O e-mail da véspera acompanha o mesmo tom.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldUseUrgentCopyOnTheDayBeforeDue()
    {
        var seller = SeedScenario(dueInLocalDays: 1);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var item = await _db.SellerInboxItems.SingleAsync();
        item.Title.Should().Be("Sua fatura vence amanhã");

        _email.Verify(x => x.SendAsync(
            "lojista@teste.com",
            It.IsAny<string>(),
            "Sua assinatura urbeat vence amanhã",
            It.IsAny<string>(),
            It.IsAny<string?>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task ProcessAsync_ShouldNotDuplicateInboxNotice_OnTheSameMilestone()
    {
        var seller = SeedScenario(dueInLocalDays: 5);
        var sut = CreateSut();

        await sut.ProcessSellerSubscriptionNotificationsAsync();
        await sut.ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerInboxItems.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task ProcessAsync_ShouldNotCreateInboxNotice_OnADayThatIsNotAWarningMilestone()
    {
        var seller = SeedScenario(dueInLocalDays: 4);

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerInboxItems.CountAsync()).Should().Be(0,
            "a régua avisa só nos dias configurados (10, 5, 2 e 1)");
    }

    [Fact]
    public async Task ProcessAsync_ShouldNotSendEmail_WhenTheDefaultChannelIsInApp()
    {
        _parameters
            .Setup(x => x.GetValueAsync(SystemParameterCatalog.SubscriptionDefaultChannelKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync("InApp");
        var seller = SeedScenario(dueInLocalDays: 5);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        (await _db.SellerInboxItems.CountAsync()).Should().Be(1);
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
    /// No canal <c>Email</c> o aviso não aparece no sininho, mas a linha é gravada mesmo assim:
    /// ela carrega a marca de idempotência do e-mail daquele marco.
    /// </summary>
    [Fact]
    public async Task ProcessAsync_ShouldKeepTheNoticeOutOfTheBell_WhenTheDefaultChannelIsEmail()
    {
        _parameters
            .Setup(x => x.GetValueAsync(SystemParameterCatalog.SubscriptionDefaultChannelKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync("Email");
        var seller = SeedScenario(dueInLocalDays: 5);
        SeedSellerEmail(seller.SellerUserId, "lojista@teste.com");

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        var notice = await _db.SellerInboxItems.SingleAsync();
        notice.Channel.Should().Be(NotificationChannel.Email);
        notice.EmailSentAtUtc.Should().NotBeNull();
        _notifications.Verify(x => x.PushSellerInboxItemAsync(
            It.IsAny<Guid>(),
            It.IsAny<SellerInboxItem>(),
            It.IsAny<CancellationToken>()), Times.Never,
            "um aviso só de e-mail não é empurrado para o sininho em tempo real");
        _email.Verify(x => x.SendAsync(
            "lojista@teste.com",
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string>(),
            It.IsAny<string?>(),
            It.IsAny<string?>(),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task ProcessAsync_ShouldPushTheLiveInboxItem_AfterThePass()
    {
        var seller = SeedScenario(dueInLocalDays: 2);

        await CreateSut().ProcessSellerSubscriptionNotificationsAsync();

        _notifications.Verify(x => x.PushSellerInboxItemAsync(
            seller.SellerUserId,
            It.Is<SellerInboxItem>(item => item.Title.Contains("2 dias")),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    private SubscriptionNotificationService CreateSut(ApplicationDbContext? db = null) => new(
        db ?? _db,
        _notifications.Object,
        new EfUnitOfWork(db ?? _db),
        _email.Object,
        new SubscriptionBillingSettingsProvider(_parameters.Object),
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
