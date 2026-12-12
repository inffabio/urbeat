using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Subscriptions;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Email;

namespace Urbeat.Infrastructure.Services;

/// <summary>
/// Régua diária da assinatura do lojista. Avisa nos marcos configurados
/// (<c>Subscription.WarningDays</c>), mantém a loja ativa durante a tolerância
/// (<c>Subscription.GraceDays</c>), bloqueia só depois dela e respeita o canal global
/// (<c>Subscription.DefaultChannel</c>) ao gravar no sininho e enviar e-mail.
/// </summary>
/// <remarks>
/// O e-mail segue cada <b>aviso emitido</b>: cada marco, cada dia de atraso e o bloqueio
/// têm o próprio e-mail, com idempotência na linha de <see cref="SellerInboxItem"/> que os
/// representa (<see cref="SellerInboxItem.EmailSentAtUtc"/>). Dias que não são marco não
/// geram aviso, portanto não geram e-mail. O canal <see cref="NotificationChannel.Email"/>
/// continua sem entrar no sininho, mas agora escreve a linha que guarda a marca do envio.
/// </remarks>
public sealed class SubscriptionNotificationService : ISubscriptionNotificationService
{
    /// <summary>Usado quando a configuração não define nenhum marco de aviso.</summary>
    private const int DefaultDueSoonDays = 5;

    /// <summary>
    /// Janela em que um aviso de cobrança sem marca de e-mail volta a ser tentado: cobre o dia
    /// do marco e a passagem seguinte, sem ressuscitar avisos de ciclos já encerrados.
    /// </summary>
    private const int NoticeEmailRetryWindowHours = 48;

    private const string SubscriptionPagePath = "/app/mensalidade";

    private readonly ApplicationDbContext _dbContext;
    private readonly INotificationService _notificationService;
    private readonly IEfUnitOfWork _efUnitOfWork;
    private readonly IEmailService _emailService;
    private readonly ISubscriptionBillingSettingsProvider _billingSettings;
    private readonly UserManager<IdentityUser<Guid>> _userManager;
    private readonly IOptions<EmailConfirmationOptions> _emailOptions;
    private readonly ILogger<SubscriptionNotificationService> _logger;

    public SubscriptionNotificationService(
        ApplicationDbContext dbContext,
        INotificationService notificationService,
        IEfUnitOfWork efUnitOfWork,
        IEmailService emailService,
        ISubscriptionBillingSettingsProvider billingSettings,
        UserManager<IdentityUser<Guid>> userManager,
        IOptions<EmailConfirmationOptions> emailOptions,
        ILogger<SubscriptionNotificationService> logger)
    {
        _dbContext = dbContext;
        _notificationService = notificationService;
        _efUnitOfWork = efUnitOfWork;
        _emailService = emailService;
        _billingSettings = billingSettings;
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
        var settings = await _billingSettings.GetAsync(cancellationToken);

        // A janela de cobrança é o maior marco configurado: a carga do ciclo precisa existir
        // desde o primeiro aviso para o lojista conseguir pagar quando for lembrado.
        var maxWarningDay = settings.WarningDays.Count > 0 ? settings.WarningDays.Max() : DefaultDueSoonDays;

        // Comparação por dia local de São Paulo: "vence em até N dias" inclui o dia
        // inteiro do vencimento, sem depender da hora da execução do job.
        var dueSoonLimitUtc = SaoPauloCalendar.StartOfDayUtc(todayLocal.AddDays(maxWarningDay));

        var items = await _dbContext.SellerSubscriptionStatuses
            .ToListAsync(cancellationToken);

        var noticesToEmail = new List<SellerInboxItem>();
        var createdInboxItems = new List<SellerInboxItem>();

        // Um marco (:d{n}) só é reencontrado no dia em que o vencimento está a exatamente n
        // dias. Se o envio falhar nesse dia, a linha fica sem marca e a passagem seguinte — já
        // fora do marco — precisa reenfileirar o aviso. A janela curta evita ressuscitar avisos
        // antigos; os guards de TrySendNoticeEmailAsync descartam o que é de um ciclo encerrado.
        var retryWindowStartUtc = now.AddHours(-NoticeEmailRetryWindowHours);
        var recentUnsentNotices = await _dbContext.SellerInboxItems
            .Where(x => x.Kind == SellerInboxItemKind.Billing
                && x.EmailSentAtUtc == null
                && x.CreatedAtUtc >= retryWindowStartUtc
                && (x.Channel == NotificationChannel.Email || x.Channel == NotificationChannel.Both))
            .ToListAsync(cancellationToken);

        foreach (var item in items)
        {
            var subscription = await _dbContext.SellerSubscriptions
                .SingleOrDefaultAsync(x => x.SellerUserId == item.SellerUserId, cancellationToken);

            var dueLocal = SaoPauloCalendar.GetLocalDate(item.NextDueDateUtc);
            var daysUntilDue = dueLocal.DayNumber - todayLocal.DayNumber;
            var daysLate = -daysUntilDue;

            // A cobrança é só o meio de pagamento do ciclo: o aviso é que carrega o e-mail.
            await EnsureOpenChargeAsync(item, subscription, dueSoonLimitUtc, now, cancellationToken);

            // O bloqueio só entra depois de esgotada a tolerância: dentro dela a loja continua
            // operando e o lojista é avisado do atraso.
            var shouldBlockStore = item.BillingStatus == SellerSubscriptionBillingStatus.Blocked
                || daysLate > settings.GraceDays;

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

            if (shouldBlockStore)
            {
                if (item.BillingStatus != SellerSubscriptionBillingStatus.Blocked)
                {
                    // Persistir o status é o que mantém a loja bloqueada até a conciliação do
                    // pagamento: o bloqueio da loja e o status da assinatura contam a mesma história.
                    item.BillingStatus = SellerSubscriptionBillingStatus.Blocked;
                }

                var blockedNotice = subscription is null
                    ? null
                    : await TryCreateInboxItemAsync(
                        item,
                        subscription,
                        settings.DefaultChannel,
                        title: "Sua loja foi bloqueada por falta de pagamento",
                        message: $"Não identificamos o pagamento da assinatura vencida em {ToLocalLabel(item.NextDueDateUtc)}. A loja volta a receber pedidos assim que o pagamento for confirmado.",
                        occurrenceKey: $"billing:{subscription.Id}:cycle:{dueLocal:yyyy-MM-dd}:blocked",
                        cancellationToken);

                if (blockedNotice is { } created)
                {
                    TrackNotice(created, createdInboxItems, noticesToEmail);
                }

                MarkNotified(item, now);
                continue;
            }

            if (daysUntilDue < 0)
            {
                var graceEndLabel = ToLocalLabel(SaoPauloCalendar.StartOfDayUtc(dueLocal.AddDays(settings.GraceDays)));
                var lateNotice = subscription is null
                    ? null
                    : await TryCreateInboxItemAsync(
                        item,
                        subscription,
                        settings.DefaultChannel,
                        title: "Sua fatura está em atraso",
                        message: $"A fatura venceu em {ToLocalLabel(item.NextDueDateUtc)} e continua em aberto. Regularize até {graceEndLabel} para evitar o bloqueio da loja.",
                        occurrenceKey: $"billing:{subscription.Id}:late:{dueLocal:yyyy-MM-dd}:{todayLocal:yyyy-MM-dd}",
                        cancellationToken);

                if (lateNotice is { } created)
                {
                    TrackNotice(created, createdInboxItems, noticesToEmail);
                }

                MarkNotified(item, now);
                continue;
            }

            if (settings.WarningDays.Contains(daysUntilDue))
            {
                var (title, message) = BuildWarningCopy(subscription, item, daysUntilDue);
                var milestoneNotice = subscription is null
                    ? null
                    : await TryCreateInboxItemAsync(
                        item,
                        subscription,
                        settings.DefaultChannel,
                        title,
                        message,
                        occurrenceKey: $"billing:{subscription.Id}:cycle:{dueLocal:yyyy-MM-dd}:d{daysUntilDue}",
                        cancellationToken);

                if (milestoneNotice is { } created)
                {
                    TrackNotice(created, createdInboxItems, noticesToEmail);
                }

                MarkNotified(item, now);
            }
        }

        // O estado da passagem é persistido antes de qualquer e-mail: a marca
        // EmailSentAtUtc do aviso só pode existir depois do save, e uma retentativa por corrida
        // (que refaz a passagem inteira) reencontra o aviso já marcado e não repete o e-mail.
        await _efUnitOfWork.SaveChangesAsync(cancellationToken);

        // Os avisos reenfileirados entram depois do laço para não duplicarem o que ele já
        // rastreou nesta passagem (por exemplo, o atraso do dia reencontrado pela chave).
        foreach (var notice in recentUnsentNotices)
        {
            if (noticesToEmail.TrueForAll(x => x.Id != notice.Id))
            {
                noticesToEmail.Add(notice);
            }
        }

        await PushInboxItemsAsync(createdInboxItems, cancellationToken);

        await SendNoticeEmailsAsync(noticesToEmail, todayLocal, settings.GraceDays, cancellationToken);
    }

    /// <summary>
    /// Separa o aviso recém-encontrado: só uma linha criada nesta passagem vai para o push, e o
    /// e-mail é enfileirado para todo aviso cujo canal inclui e-mail e cuja marca ainda não existe
    /// — inclusive o que já estava no banco e teve o envio anterior falhando.
    /// </summary>
    private static void TrackNotice(
        (SellerInboxItem Notice, bool IsNew) created,
        List<SellerInboxItem> createdInboxItems,
        List<SellerInboxItem> noticesToEmail)
    {
        if (created.IsNew)
        {
            createdInboxItems.Add(created.Notice);
        }

        if (ShouldSendEmail(created.Notice.Channel) && created.Notice.EmailSentAtUtc is null)
        {
            noticesToEmail.Add(created.Notice);
        }
    }

    private static void MarkNotified(SellerSubscriptionStatus status, DateTime nowUtc)
    {
        status.LastNotifiedAtUtc = nowUtc;
        status.MarkAsUpdated();
    }

    private static (string Title, string Message) BuildWarningCopy(
        SellerSubscription? subscription,
        SellerSubscriptionStatus status,
        int daysUntilDue)
    {
        var amount = subscription is null
            ? "sua assinatura"
            : subscription.PlanAmount.ToString("C", System.Globalization.CultureInfo.GetCultureInfo("pt-BR"));
        var dueLabel = ToLocalLabel(status.NextDueDateUtc);

        if (daysUntilDue == 1)
        {
            return (
                "Sua fatura vence amanhã",
                $"Sua fatura de {amount} vence amanhã ({dueLabel}). Pague hoje para evitar o bloqueio da loja.");
        }

        return (
            $"Sua fatura vence em {daysUntilDue} dias",
            $"Sua fatura de {amount} vence em {dueLabel}. Pague até a data para manter a loja sem bloqueios.");
    }

    private static bool ShouldSendEmail(NotificationChannel channel)
        => channel is NotificationChannel.Email or NotificationChannel.Both;

    /// <summary>
    /// Obtém o aviso do sininho do lojista para o marco, respeitando a idempotência por
    /// <see cref="SellerInboxItem.OccurrenceKey"/> — o mesmo marco nunca gera duas linhas.
    /// Quando o aviso já existe ele volta rastreado, para que a marca de e-mail
    /// (<see cref="SellerInboxItem.EmailSentAtUtc"/>) possa ser aplicada a ele; <c>IsNew</c>
    /// diz se a linha é desta passagem. O canal <see cref="NotificationChannel.Email"/> grava a
    /// linha (ela guarda a marca do envio) mas nunca aparece no sininho.
    /// </summary>
    private async Task<(SellerInboxItem Notice, bool IsNew)?> TryCreateInboxItemAsync(
        SellerSubscriptionStatus status,
        SellerSubscription subscription,
        NotificationChannel channel,
        string title,
        string message,
        string occurrenceKey,
        CancellationToken cancellationToken)
    {
        var existing = await _dbContext.SellerInboxItems
            .FirstOrDefaultAsync(x => x.OccurrenceKey == occurrenceKey, cancellationToken);

        if (existing is not null)
        {
            return (existing, IsNew: false);
        }

        var inboxItem = new SellerInboxItem
        {
            RecipientUserId = status.SellerUserId,
            StoreId = subscription.StoreId,
            Kind = SellerInboxItemKind.Billing,
            Channel = channel,
            Title = title,
            Message = message,
            LinkUrl = BuildPaymentUrl(),
            OccurrenceKey = occurrenceKey
        };

        await _dbContext.SellerInboxItems.AddAsync(inboxItem, cancellationToken);

        return (inboxItem, IsNew: true);
    }

    /// <summary>
    /// Publica os itens recém-criados no canal em tempo real, depois do commit. O item já está
    /// persistido: uma falha de push não pode desfazer a passagem nem impedir o e-mail.
    /// </summary>
    private async Task PushInboxItemsAsync(
        IReadOnlyList<SellerInboxItem> inboxItems,
        CancellationToken cancellationToken)
    {
        foreach (var inboxItem in inboxItems)
        {
            if (inboxItem.Channel == NotificationChannel.Email)
            {
                // O canal E-mail não entra no sininho: a linha existe apenas para guardar o aviso
                // e a marca do envio.
                continue;
            }

            try
            {
                await _notificationService.PushSellerInboxItemAsync(
                    inboxItem.RecipientUserId,
                    inboxItem,
                    cancellationToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(
                    ex,
                    "Could not push subscription inbox item {InboxItemId}; it stays in the inbox.",
                    inboxItem.Id);
            }
        }
    }

    /// <summary>
    /// Garante uma cobrança em aberto para o lojista pagar quando o vencimento entra na janela de
    /// lembrete ou já venceu. Assinaturas anteriores à integração com o Mercado Pago podem não ter
    /// nenhuma carga; a chave determinística por ciclo impede duplicação entre execuções e entre
    /// workers. Uma carga em aberto (inclusive recusada) já basta e nunca é recriada.
    /// </summary>
    /// <returns>
    /// A cobrança criada nesta execução (ainda não salva) ou <see langword="null"/> quando já
    /// existia uma carga em aberto. O e-mail não depende mais dela: o aviso emitido é quem
    /// carrega a marca do envio.
    /// </returns>
    private async Task<SellerSubscriptionCharge?> EnsureOpenChargeAsync(
        SellerSubscriptionStatus status,
        SellerSubscription? subscription,
        DateTime dueSoonLimitUtc,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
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
    /// Envia o e-mail de cada aviso depois do save da passagem e persiste as marcas em um segundo
    /// save. O envio é <b>ao menos uma vez</b>: se o segundo save falhar (ou o processo morrer
    /// antes dele), o e-mail já saiu mas a marca não foi persistida, e o aviso volta a ser
    /// enfileirado na próxima passagem que reencontrar a mesma chave de ocorrência.
    /// O SMTP não deduplica por chave (`idempotencyKey` só vira o `Message-Id`); um aviso
    /// repetido é aceitável — perder o aviso de vencimento não é.
    /// A chave de marco (<c>:d{n}</c>) só é procurada enquanto o vencimento está a exatamente
    /// <c>n</c> dias, mas o aviso sem marca continua elegível por
    /// <see cref="NoticeEmailRetryWindowHours"/> horas: a passagem seguinte do dia ainda o
    /// reenfileira, e os guards de <see cref="TrySendNoticeEmailAsync"/> descartam o que já
    /// pertence a um ciclo encerrado (marco vencido pelo ciclo novo e bloqueio já regularizado).
    /// Atraso e bloqueio recorrem em chaves por dia e por ciclo e por isso se recuperam sozinhos.
    /// </summary>
    private async Task SendNoticeEmailsAsync(
        IReadOnlyList<SellerInboxItem> notices,
        DateOnly todayLocal,
        int graceDays,
        CancellationToken cancellationToken)
    {
        if (notices.Count == 0)
        {
            return;
        }

        foreach (var notice in notices)
        {
            await TrySendNoticeEmailAsync(notice, todayLocal, graceDays, cancellationToken);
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
                "Subscription notice e-mail marks could not be persisted; the next run may send the notice again (at-least-once delivery).");
        }
    }

    /// <summary>
    /// Envia o e-mail de um aviso no máximo uma vez. O aviso é relido depois do save da passagem e
    /// <see cref="SellerInboxItem.EmailSentAtUtc"/> é a marca de idempotência persistida: um aviso
    /// já marcado (inclusive por outra execução) nunca recebe um segundo e-mail. O texto sai do tipo
    /// do aviso — marco, atraso ou bloqueio — e dos dados da assinatura, não da cobrança.
    /// </summary>
    private async Task TrySendNoticeEmailAsync(
        SellerInboxItem queued,
        DateOnly todayLocal,
        int graceDays,
        CancellationToken cancellationToken)
    {
        var notice = await _dbContext.SellerInboxItems
            .SingleOrDefaultAsync(x => x.Id == queued.Id, cancellationToken);

        if (notice is null || notice.EmailSentAtUtc is not null)
        {
            return;
        }

        var subscription = await _dbContext.SellerSubscriptions
            .SingleOrDefaultAsync(x => x.SellerUserId == notice.RecipientUserId, cancellationToken);

        if (subscription is null)
        {
            _logger.LogWarning(
                "Subscription notice e-mail skipped: inbox item {InboxItemId} has no matching subscription.",
                notice.Id);
            return;
        }

        var user = await _userManager.FindByIdAsync(notice.RecipientUserId.ToString());

        if (user is null || string.IsNullOrWhiteSpace(user.Email))
        {
            _logger.LogWarning(
                "Subscription notice e-mail skipped: seller {SellerUserId} has no e-mail address.",
                notice.RecipientUserId);
            return;
        }

        var paymentUrl = BuildPaymentUrl();
        var dueLocal = SaoPauloCalendar.GetLocalDate(subscription.NextBillingDateUtc);
        var dueDateLabel = ToLocalLabel(subscription.NextBillingDateUtc);
        var periodLabel = subscription.BillingPeriod == SubscriptionBillingPeriod.Annual ? "anual" : "mensal";
        var occurrenceKey = notice.OccurrenceKey ?? string.Empty;

        (string Subject, string HtmlBody) email;

        if (occurrenceKey.EndsWith(":blocked", StringComparison.Ordinal))
        {
            // Um aviso reenfileirado só vale enquanto a assinatura continua bloqueada: depois da
            // regularização ele contaria um estado que não existe mais.
            var status = await _dbContext.SellerSubscriptionStatuses
                .SingleOrDefaultAsync(x => x.SellerUserId == notice.RecipientUserId, cancellationToken);

            if (status?.BillingStatus != SellerSubscriptionBillingStatus.Blocked)
            {
                return;
            }

            email = EmailTemplates.BuildSubscriptionPaymentBlocked(
                subscription.PlanName,
                subscription.PlanAmount,
                periodLabel,
                dueDateLabel,
                paymentUrl);
        }
        else if (occurrenceKey.Contains(":late:", StringComparison.Ordinal))
        {
            var daysLate = todayLocal.DayNumber - dueLocal.DayNumber;

            if (daysLate <= 0)
            {
                return;
            }

            var graceEndLabel = ToLocalLabel(SaoPauloCalendar.StartOfDayUtc(dueLocal.AddDays(graceDays)));
            email = EmailTemplates.BuildSubscriptionPaymentLate(
                subscription.PlanName,
                subscription.PlanAmount,
                periodLabel,
                daysLate,
                dueDateLabel,
                graceEndLabel,
                paymentUrl);
        }
        else
        {
            var daysUntilDue = dueLocal.DayNumber - todayLocal.DayNumber;

            if (daysUntilDue < 0)
            {
                return;
            }

            // Reenfileirado de um ciclo já encerrado (a contagem voltou a ~30 dias), o marco do
            // vencimento antigo não pode ser enviado com a contagem do ciclo novo.
            if (TryGetMilestoneDay(occurrenceKey, out var milestoneDay) && daysUntilDue > milestoneDay)
            {
                return;
            }

            email = EmailTemplates.BuildSubscriptionPaymentReminder(
                subscription.PlanName,
                subscription.PlanAmount,
                periodLabel,
                daysUntilDue,
                dueDateLabel,
                paymentUrl);
        }

        try
        {
            await _emailService.SendAsync(
                user.Email,
                user.UserName ?? user.Email,
                email.Subject,
                email.HtmlBody,
                textBody: null,
                idempotencyKey: $"sub-notice-{notice.Id:N}",
                cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Uma falha de e-mail não pode impedir o bloqueio/desbloqueio das outras lojas.
            _logger.LogError(
                ex,
                "Subscription notice e-mail failed for inbox item {InboxItemId} of seller {SellerUserId}.",
                notice.Id,
                notice.RecipientUserId);
            return;
        }

        notice.EmailSentAtUtc = DateTime.UtcNow;
        notice.MarkAsUpdated();
    }

    /// <summary>Lê o <c>n</c> da chave de marco (<c>...:d{n}</c>); falso para atraso e bloqueio.</summary>
    private static bool TryGetMilestoneDay(string occurrenceKey, out int milestoneDay)
    {
        milestoneDay = 0;
        var markerIndex = occurrenceKey.LastIndexOf(":d", StringComparison.Ordinal);

        return markerIndex >= 0
            && int.TryParse(occurrenceKey.AsSpan(markerIndex + 2), out milestoneDay);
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
