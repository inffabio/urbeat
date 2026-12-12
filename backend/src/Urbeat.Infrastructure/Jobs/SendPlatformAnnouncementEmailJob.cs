using Hangfire;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Urbeat.Application.Interfaces;
using Urbeat.Infrastructure.Hangfire;
using Urbeat.Infrastructure.Identity;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services;
using Urbeat.Infrastructure.Services.Email;

namespace Urbeat.Infrastructure.Jobs;

/// <summary>
/// Entrega por e-mail de um comunicado a um único lojista. O payload carrega apenas ids: o
/// conteúdo é relido da campanha persistida, então o job sobrevive a reinício e a execução
/// tardia. A chave de idempotência é determinística por (campanha, destinatário) e vira o
/// <c>Message-Id</c>, de modo que uma retentativa não gera uma segunda mensagem lógica.
/// </summary>
[Queue(HangfireQueues.Communications)]
public sealed class SendPlatformAnnouncementEmailJob
{
    private readonly ApplicationDbContext _dbContext;
    private readonly IEmailService _emailService;
    private readonly UserManager<IdentityUser<Guid>> _userManager;
    private readonly EmailConfirmationOptions _options;
    private readonly ILogger<SendPlatformAnnouncementEmailJob> _logger;

    public SendPlatformAnnouncementEmailJob(
        ApplicationDbContext dbContext,
        IEmailService emailService,
        UserManager<IdentityUser<Guid>> userManager,
        IOptions<EmailConfirmationOptions> options,
        ILogger<SendPlatformAnnouncementEmailJob> logger)
    {
        _dbContext = dbContext;
        _emailService = emailService;
        _userManager = userManager;
        _options = options.Value;
        _logger = logger;
    }

    public async Task ExecuteAsync(Guid announcementId, Guid recipientUserId)
    {
        var announcement = await _dbContext.PlatformAnnouncements
            .AsNoTracking()
            .FirstOrDefaultAsync(x => x.Id == announcementId);

        if (announcement is null)
        {
            _logger.LogInformation(
                "{EventType} | Announcement no longer exists | AnnouncementId={AnnouncementId}",
                "PLATFORM_ANNOUNCEMENT_EMAIL_SKIPPED",
                announcementId);
            return;
        }

        var occurrenceKey = PlatformAnnouncementService.OccurrenceKey(announcementId, recipientUserId);
        var inboxItem = await _dbContext.SellerInboxItems
            .FirstOrDefaultAsync(x => x.OccurrenceKey == occurrenceKey);

        if (inboxItem?.EmailSentAtUtc is not null)
        {
            _logger.LogInformation(
                "{EventType} | Announcement e-mail already sent | AnnouncementId={AnnouncementId} | RecipientUserId={RecipientUserId}",
                "PLATFORM_ANNOUNCEMENT_EMAIL_SKIPPED",
                announcementId,
                recipientUserId);
            return;
        }

        var recipient = await _userManager.FindByIdAsync(recipientUserId.ToString());
        if (recipient is null || string.IsNullOrWhiteSpace(recipient.Email))
        {
            _logger.LogWarning(
                "{EventType} | Announcement recipient without a deliverable e-mail | AnnouncementId={AnnouncementId} | RecipientUserId={RecipientUserId}",
                "PLATFORM_ANNOUNCEMENT_EMAIL_SKIPPED",
                announcementId,
                recipientUserId);
            return;
        }

        var (subject, html) = EmailTemplates.BuildPlatformAnnouncement(
            announcement.Title,
            announcement.Message,
            CreateActionUrl());

        try
        {
            await _emailService.SendAsync(
                recipient.Email,
                recipient.UserName ?? recipient.Email,
                subject,
                html,
                textBody: null,
                idempotencyKey: CreateMessageIdempotencyKey(announcementId, recipientUserId),
                cancellationToken: CancellationToken.None);

            if (inboxItem is not null)
            {
                // O carimbo impede o reenvio em uma nova reentrega da campanha. Falha ao gravar
                // aqui só custa um eventual e-mail duplicado na próxima tentativa — o SMTP já é
                // at-least-once e a chave determinística reduz esse risco.
                inboxItem.EmailSentAtUtc = DateTime.UtcNow;
                await _dbContext.SaveChangesAsync(CancellationToken.None);
            }

            _logger.LogInformation(
                "{EventType} | Announcement e-mail sent | AnnouncementId={AnnouncementId} | RecipientUserId={RecipientUserId}",
                "PLATFORM_ANNOUNCEMENT_EMAIL_SENT",
                announcementId,
                recipientUserId);
        }
        catch (Exception exception)
        {
            // Nunca registrar o endereço do destinatário.
            _logger.LogError(
                exception,
                "{EventType} | Announcement e-mail failed | AnnouncementId={AnnouncementId} | RecipientUserId={RecipientUserId}",
                "PLATFORM_ANNOUNCEMENT_EMAIL_FAILED",
                announcementId,
                recipientUserId);
            throw;
        }
    }

    /// <summary>
    /// Chave estável por (campanha, destinatário). É o lado esquerdo do <c>Message-Id</c>, então
    /// precisa ser um dot-atom RFC 5322 válido: sem dois-pontos, espaço ou especiais.
    /// </summary>
    internal static string CreateMessageIdempotencyKey(Guid announcementId, Guid recipientUserId) =>
        $"announcement-{announcementId:N}-{recipientUserId:N}";

    private string CreateActionUrl()
    {
        var baseUrl = _options.FrontendBaseUrl.TrimEnd('/');
        return $"{baseUrl}/app";
    }
}
