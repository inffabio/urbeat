using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Email;

namespace Urbeat.Infrastructure.Services;

/// <summary>
/// Job diário da assinatura do lojista. Bloqueia/desbloqueia a loja pela situação
/// de cobrança, publica as notificações in-app e envia o e-mail de lembrete de
/// vencimento dentro da janela configurada em <c>Subscription.DueSoonDays</c>.
/// </summary>
public sealed class SubscriptionNotificationService : ISubscriptionNotificationService
{
    /// <summary>Usado quando o parâmetro não existe; o padrão do negócio é 5 dias.</summary>
    private const int DefaultDueSoonDays = 5;

    private const string DueSoonDaysParameterKey = "Subscription.DueSoonDays";
    private const string SubscriptionPagePath = "/app/mensalidade";

    private readonly ApplicationDbContext _dbContext;
    private readonly INotificationService _notificationService;
    private readonly IEfUnitOfWork _efUnitOfWork;
    private readonly IEmailService _emailService;
    private readonly ISystemParameterService _systemParameterService;
    private readonly UserManager<IdentityUser<Guid>> _userManager;
    private readonly IOptions<EmailConfirmationOptions> _emailOptions;
    private readonly ILogger<SubscriptionNotificationService> _logger;

    public SubscriptionNotificationService(
        ApplicationDbContext dbContext,
        INotificationService notificationService,
        IEfUnitOfWork efUnitOfWork,
        IEmailService emailService,
        ISystemParameterService systemParameterService,
        UserManager<IdentityUser<Guid>> userManager,
        IOptions<EmailConfirmationOptions> emailOptions,
        ILogger<SubscriptionNotificationService> logger)
    {
        _dbContext = dbContext;
        _notificationService = notificationService;
        _efUnitOfWork = efUnitOfWork;
        _emailService = emailService;
        _systemParameterService = systemParameterService;
        _userManager = userManager;
        _emailOptions = emailOptions;
        _logger = logger;
    }

    public async Task ProcessSellerSubscriptionNotificationsAsync(CancellationToken cancellationToken = default)
    {
        try
        {
            await RunPassAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (IsRetryablePass(exception))
        {
            // Duas corridas são esperadas: dois workers passando pela consulta antes de qualquer
            // um gravar a cobrança do ciclo (índice único de IdempotencyKey) e uma alteração da
            // cobrança/loja entre a leitura e o save. Nada foi persistido e nenhum e-mail saiu
            // antes do save, então basta descartar o tracker e refazer a passagem — agora a
            // consulta enxerga o vencedor e o lembrete não é reenviado.
            _logger.LogWarning(
                exception,
                "Subscription notification pass lost a race; retrying once.");

            _dbContext.ChangeTracker.Clear();
            await RunPassAsync(cancellationToken);
        }
    }

    private async Task RunPassAsync(CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;
        var todayLocal = SaoPauloCalendar.GetLocalDate(now);
        var dueSoonDays = await ResolveDueSoonDaysAsync(cancellationToken);

        // Comparação por dia local de São Paulo: "vence em até N dias" inclui o dia
        // inteiro do vencimento, sem depender da hora da execução do job.
        var dueSoonLimitUtc = SaoPauloCalendar.StartOfDayUtc(todayLocal.AddDays(dueSoonDays));

        var items = await _dbContext.SellerSubscriptionStatuses
            .ToListAsync(cancellationToken);

        var reminderChargeIds = new List<Guid>();

        foreach (var item in items)
        {
            var pendingCharge = await EnsureOpenChargeAsync(item, dueSoonLimitUtc, now, cancellationToken);

            // Vencido só depois do fim do dia local de São Paulo: comparar o instante com
            // `now` bloquearia a loja às 00:00 do dia do vencimento, antes de o lojista ter
            // o dia inteiro para pagar (mesma convenção de SellerSubscriptionStatusService).
            var isOverdueLocal = SaoPauloCalendar.GetLocalDate(item.NextDueDateUtc) < todayLocal;

            var shouldBlockStore = item.BillingStatus is SellerSubscriptionBillingStatus.Overdue or SellerSubscriptionBillingStatus.Blocked
                || isOverdueLocal;

            var store = await _dbContext.Stores
                .SingleOrDefaultAsync(x => x.OwnerUserId == item.SellerUserId, cancellationToken);

            if (store is not null)
            {
                if (store.IsSubscriptionBlocked && !shouldBlockStore)
                {
                    // Regularizada a assinatura, a loja volta a operar sozinha e os horários decidem
                    // se ela está aberta agora. Sem isso o desbloqueio deixava a loja fechada, e o
                    // lojista só sairia disso clicando em "Retomar operação".
                    store.ResumeOperationAfterSubscriptionRegularized();
                }
                else
                {
                    // Bloquear não mexe em IsOpen: a assinatura só fecha a porta do bloqueio, e a
                    // operação escolhida pelo lojista (inclusive pausar) é preservada.
                    store.IsSubscriptionBlocked = shouldBlockStore;
                    store.MarkAsUpdated();
                }
            }

            if (item.BillingStatus == SellerSubscriptionBillingStatus.Blocked)
            {
                await _notificationService.NotifySellerSubscriptionStatusAsync(
                    item.SellerUserId,
                    item.Id,
                    NotificationType.StoreBlockedBySubscription,
                    $"Sua loja foi bloqueada por inadimplencia. Vencimento em {ToLocalLabel(item.NextDueDateUtc)}.",
                    cancellationToken);

                item.LastNotifiedAtUtc = now;
                item.MarkAsUpdated();

                continue;
            }

            if (item.BillingStatus == SellerSubscriptionBillingStatus.Overdue || isOverdueLocal)
            {
                await _notificationService.NotifySellerSubscriptionStatusAsync(
                    item.SellerUserId,
                    item.Id,
                    NotificationType.SubscriptionOverdue,
                    $"Sua assinatura esta vencida desde {ToLocalLabel(item.NextDueDateUtc)}. Regularize para evitar bloqueio.",
                    cancellationToken);

                item.LastNotifiedAtUtc = now;
                item.MarkAsUpdated();

                continue;
            }

            if (item.NextDueDateUtc < dueSoonLimitUtc)
            {
                await _notificationService.NotifySellerSubscriptionStatusAsync(
                    item.SellerUserId,
                    item.Id,
                    NotificationType.SubscriptionDueSoon,
                    $"Sua assinatura vence em {ToLocalLabel(item.NextDueDateUtc)}.",
                    cancellationToken);

                item.LastNotifiedAtUtc = now;
                item.MarkAsUpdated();

                var reminderChargeId = await ResolveReminderChargeIdAsync(item, pendingCharge, cancellationToken);

                if (reminderChargeId is not null)
                {
                    reminderChargeIds.Add(reminderChargeId.Value);
                }
            }
        }

        // O estado da passagem é persistido antes de qualquer e-mail: a marca
        // ReminderEmailSentAtUtc só pode existir depois do save, e uma retentativa por corrida
        // (que refaz a passagem inteira) nunca chega aqui com um lembrete já enviado.
        await _efUnitOfWork.SaveChangesAsync(cancellationToken);

        await SendRemindersAsync(reminderChargeIds, todayLocal, cancellationToken);
    }

    /// <summary>
    /// Garante uma cobrança em aberto para o lojista pagar quando o vencimento entra na janela de
    /// lembrete ou já venceu. Assinaturas anteriores à integração com o Mercado Pago podem não ter
    /// nenhuma carga; a chave determinística por ciclo impede duplicação entre execuções e entre
    /// workers. Uma carga em aberto (inclusive recusada) já basta e nunca é recriada.
    /// </summary>
    /// <returns>
    /// A cobrança criada nesta execução (ainda não salva) ou <see langword="null"/> quando já
    /// existia uma carga em aberto. O chamador usa o id para o lembrete, enviado só depois do save.
    /// </returns>
    private async Task<SellerSubscriptionCharge?> EnsureOpenChargeAsync(
        SellerSubscriptionStatus status,
        DateTime dueSoonLimitUtc,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        var subscription = await _dbContext.SellerSubscriptions
            .SingleOrDefaultAsync(x => x.SellerUserId == status.SellerUserId, cancellationToken);

        if (subscription is null
            || subscription.Status == SellerSubscriptionBillingStatus.Blocked
            || subscription.NextBillingDateUtc > dueSoonLimitUtc)
        {
            return null;
        }

        var hasOpenCharge = await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .AnyAsync(x => x.SellerUserId == status.SellerUserId
                && x.Status != SellerSubscriptionChargeStatus.Paid
                && x.Status != SellerSubscriptionChargeStatus.Cancelled,
                cancellationToken);

        if (hasOpenCharge)
        {
            return null;
        }

        var dueDateUtc = subscription.NextBillingDateUtc;

        if (dueDateUtc < nowUtc.AddYears(-1))
        {
            // Uma data antiga demais (semente legada corrompida) não gera cobrança silenciosa.
            _logger.LogWarning(
                "Subscription {SubscriptionId} has an unexpected next billing date {NextBillingDateUtc:O}; skipped open charge creation.",
                subscription.Id,
                subscription.NextBillingDateUtc);
            return null;
        }

        var idempotencyKey =
            $"subscription:{subscription.Id}:cycle:{SaoPauloCalendar.GetLocalDate(dueDateUtc):yyyy-MM-dd}";

        var alreadyCreated = await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .AnyAsync(x => x.IdempotencyKey == idempotencyKey, cancellationToken);

        if (alreadyCreated)
        {
            return null;
        }

        var charge = new SellerSubscriptionCharge
        {
            SellerUserId = subscription.SellerUserId,
            StoreId = subscription.StoreId,
            SubscriptionId = subscription.Id,
            PlanId = subscription.PlanId,
            PlanNameSnapshot = subscription.PlanName,
            Amount = subscription.PlanAmount,
            BillingPeriod = subscription.BillingPeriod,
            Status = SellerSubscriptionChargeStatus.AwaitingGateway,
            DueDateUtc = dueDateUtc,
            BillingPeriodStartUtc = dueDateUtc,
            BillingPeriodEndUtc = SubscriptionBillingCalculator.CalculatePeriodEndUtc(dueDateUtc, subscription.BillingPeriod),
            IdempotencyKey = idempotencyKey
        };

        await _dbContext.SellerSubscriptionCharges.AddAsync(charge, cancellationToken);

        return charge;
    }

    /// <summary>
    /// Cobrança que o lembrete representa: a criada nesta execução (ainda sem id persistido, mas
    /// com <see cref="SellerSubscriptionCharge.Id"/> já atribuído) ou, quando já existia, a
    /// cobrança em aberto mais antiga ainda sem lembrete enviado.
    /// </summary>
    private async Task<Guid?> ResolveReminderChargeIdAsync(
        SellerSubscriptionStatus status,
        SellerSubscriptionCharge? pendingCharge,
        CancellationToken cancellationToken)
    {
        if (pendingCharge is not null)
        {
            return pendingCharge.Id;
        }

        return await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .Where(x => x.SellerUserId == status.SellerUserId
                && (x.Status == SellerSubscriptionChargeStatus.AwaitingGateway
                    || x.Status == SellerSubscriptionChargeStatus.Pending)
                && x.ReminderEmailSentAtUtc == null)
            .OrderBy(x => x.DueDateUtc)
            .Select(x => (Guid?)x.Id)
            .FirstOrDefaultAsync(cancellationToken);
    }

    /// <summary>
    /// Envia os lembretes depois do save da passagem e persiste as marcas em um segundo save.
    /// O envio é <b>ao menos uma vez</b>: se o segundo save falhar (ou o processo morrer antes
    /// dele), o e-mail já saiu mas a marca não foi persistida, e a próxima execução reenvia. O SMTP
    /// não deduplica por chave (`idempotencyKey` só vira o `Message-Id`); um lembrete repetido é
    /// aceitável — perder o aviso de vencimento não é.
    /// </summary>
    private async Task SendRemindersAsync(
        IReadOnlyList<Guid> chargeIds,
        DateOnly todayLocal,
        CancellationToken cancellationToken)
    {
        if (chargeIds.Count == 0)
        {
            return;
        }

        foreach (var chargeId in chargeIds)
        {
            await TrySendPaymentReminderAsync(chargeId, todayLocal, cancellationToken);
        }

        try
        {
            await _efUnitOfWork.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception)
        {
            _dbContext.ChangeTracker.Clear();
            _logger.LogWarning(
                exception,
                "Subscription reminder marks could not be persisted; the next run may send the reminder again (at-least-once delivery).");
        }
    }

    /// <summary>
    /// Envia o e-mail de lembrete no máximo uma vez por cobrança. A cobrança é relida depois do
    /// save da passagem e <c>ReminderEmailSentAtUtc</c> é a marca de idempotência persistida: uma
    /// cobrança já marcada (inclusive por outra execução) nunca recebe um segundo lembrete.
    /// </summary>
    private async Task TrySendPaymentReminderAsync(
        Guid chargeId,
        DateOnly todayLocal,
        CancellationToken cancellationToken)
    {
        var charge = await _dbContext.SellerSubscriptionCharges
            .SingleOrDefaultAsync(x => x.Id == chargeId, cancellationToken);

        if (charge is null || charge.ReminderEmailSentAtUtc is not null)
        {
            return;
        }

        // A contagem sai da própria cobrança escolhida: é a data que o e-mail mostra,
        // e a cobrança em aberto pode ter vencimento anterior ao NextDueDate do status.
        var daysUntilDue = SaoPauloCalendar.GetLocalDate(charge.DueDateUtc).DayNumber - todayLocal.DayNumber;

        if (daysUntilDue < 0)
        {
            return;
        }

        var user = await _userManager.FindByIdAsync(charge.SellerUserId.ToString());

        if (user is null || string.IsNullOrWhiteSpace(user.Email))
        {
            _logger.LogWarning(
                "Subscription payment reminder skipped: seller {SellerUserId} has no e-mail address.",
                charge.SellerUserId);
            return;
        }

        var paymentUrl = BuildPaymentUrl();
        var (subject, htmlBody) = EmailTemplates.BuildSubscriptionPaymentReminder(
            charge.PlanNameSnapshot,
            charge.Amount,
            charge.BillingPeriod == SubscriptionBillingPeriod.Annual ? "anual" : "mensal",
            daysUntilDue,
            ToLocalLabel(charge.DueDateUtc),
            paymentUrl);

        var idempotencyKey = $"sub-reminder:{charge.Id}:{SaoPauloCalendar.GetLocalDate(charge.DueDateUtc):yyyyMMdd}";

        try
        {
            await _emailService.SendAsync(
                user.Email,
                user.UserName ?? user.Email,
                subject,
                htmlBody,
                textBody: null,
                idempotencyKey: idempotencyKey,
                cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Uma falha de e-mail não pode impedir o bloqueio/desbloqueio das outras lojas.
            _logger.LogError(
                ex,
                "Subscription payment reminder failed for charge {ChargeId} of seller {SellerUserId}.",
                charge.Id,
                charge.SellerUserId);
            return;
        }

        charge.ReminderEmailSentAtUtc = DateTime.UtcNow;
        charge.MarkAsUpdated();
    }

    private async Task<int> ResolveDueSoonDaysAsync(CancellationToken cancellationToken)
    {
        try
        {
            var raw = await _systemParameterService.GetValueAsync(DueSoonDaysParameterKey, cancellationToken);

            return int.TryParse(raw, out var days) && days >= 0 ? days : DefaultDueSoonDays;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "Could not read {Key}; using {Default} days.", DueSoonDaysParameterKey, DefaultDueSoonDays);
            return DefaultDueSoonDays;
        }
    }

    /// <summary>
    /// Usa a mesma URL de frontend dos outros e-mails transacionais
    /// (<see cref="EmailConfirmationOptions.FrontendBaseUrl"/>), configurada por ambiente no
    /// <c>appsettings</c> e no deploy — sem fallback silencioso para localhost em produção.
    /// </summary>
    private string BuildPaymentUrl()
    {
        var baseUrl = _emailOptions.Value.FrontendBaseUrl;

        if (string.IsNullOrWhiteSpace(baseUrl))
        {
            _logger.LogWarning(
                "EmailConfirmation:FrontendBaseUrl is empty; the subscription reminder link may be unusable.");
            baseUrl = "http://localhost:4200";
        }

        return $"{baseUrl.TrimEnd('/')}{SubscriptionPagePath}";
    }

    private static string ToLocalLabel(DateTime utc) =>
        SaoPauloCalendar.GetLocalDate(utc).ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>
    /// Só a corrida pela criação da cobrança do ciclo conta como concorrência esperada: o índice
    /// único de <c>SellerSubscriptionCharges.IdempotencyKey</c>. Qualquer outra violação é um
    /// defeito e precisa subir como erro.
    /// </summary>
    private static bool IsDuplicateOpenCharge(DbUpdateException exception)
        => exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg
           && pg.MessageText.Contains("IX_SellerSubscriptionCharges_IdempotencyKey", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Corridas esperadas entre execuções concorrentes do job: a criação simultânea da cobrança do
    /// ciclo (índice único) ou uma alteração de cobrança/loja entre a leitura e o save. Refazer a
    /// passagem relê o estado vencedor e, como os e-mails só saem depois do save, não duplica
    /// lembrete. Qualquer outra violação é defeito e precisa subir como erro.
    /// </summary>
    private static bool IsRetryablePass(DbUpdateException exception)
        => exception is DbUpdateConcurrencyException || IsDuplicateOpenCharge(exception);
}
