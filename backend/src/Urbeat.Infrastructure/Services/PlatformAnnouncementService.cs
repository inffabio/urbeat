using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Jobs;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.Infrastructure.Services;

/// <summary>
/// Orquestra os comunicados manuais do administrador. A campanha (<see cref="PlatformAnnouncement"/>)
/// é gravada antes de qualquer entrega; cada lojista recebe o próprio
/// <see cref="SellerInboxItem"/> com chave de ocorrência determinística, o que torna a
/// reentrega idempotente. O e-mail sai pela fila de comunicações — uma falha dele não desfaz
/// o item no sininho, e uma falha do push ao vivo não desfaz nada do que já foi persistido.
/// </summary>
public sealed class PlatformAnnouncementService : IPlatformAnnouncementService
{
    private readonly ApplicationDbContext _dbContext;
    private readonly INotificationService _notifications;
    private readonly IEfUnitOfWork _unitOfWork;
    private readonly IBackgroundJobClient _backgroundJobClient;
    private readonly ILogger<PlatformAnnouncementService> _logger;

    public PlatformAnnouncementService(
        ApplicationDbContext dbContext,
        INotificationService notifications,
        IEfUnitOfWork unitOfWork,
        IBackgroundJobClient backgroundJobClient,
        ILogger<PlatformAnnouncementService> logger)
    {
        _dbContext = dbContext;
        _notifications = notifications;
        _unitOfWork = unitOfWork;
        _backgroundJobClient = backgroundJobClient;
        _logger = logger;
    }

    public async Task<PlatformAnnouncementResponseDto?> CreateAsync(
        Guid actorUserId,
        CreatePlatformAnnouncementRequest request,
        CancellationToken cancellationToken = default)
    {
        var recipients = await ResolveRecipientsAsync(
            request.Audience,
            request.TargetSellerUserId,
            cancellationToken);

        if (recipients is null)
        {
            return null;
        }

        var announcement = new PlatformAnnouncement
        {
            Title = request.Title.Trim(),
            Message = request.Message.Trim(),
            Channel = request.Channel,
            Audience = request.Audience,
            TargetSellerUserId = request.Audience == AnnouncementAudience.SpecificSeller
                ? request.TargetSellerUserId
                : null,
            CreatedByUserId = actorUserId,
            RecipientCount = recipients.Count
        };

        _dbContext.PlatformAnnouncements.Add(announcement);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        await DeliverAsync(announcement, recipients, cancellationToken);

        _logger.LogInformation(
            "{EventType} | Platform announcement created | AnnouncementId={AnnouncementId} | Audience={Audience} | Channel={Channel} | Recipients={Recipients}",
            "PLATFORM_ANNOUNCEMENT_CREATED",
            announcement.Id,
            announcement.Audience,
            announcement.Channel,
            announcement.RecipientCount);

        return ToDto(announcement);
    }

    public async Task<int> DispatchAsync(Guid announcementId, CancellationToken cancellationToken = default)
    {
        var announcement = await _dbContext.PlatformAnnouncements
            .FirstOrDefaultAsync(x => x.Id == announcementId, cancellationToken);

        if (announcement is null)
        {
            return 0;
        }

        var recipients = await ResolveRecipientsAsync(
            announcement.Audience,
            announcement.TargetSellerUserId,
            cancellationToken);

        if (recipients is null)
        {
            recipients = [];
        }

        await DeliverAsync(announcement, recipients, cancellationToken);

        if (announcement.RecipientCount != recipients.Count)
        {
            announcement.RecipientCount = recipients.Count;
            announcement.MarkAsUpdated();
            await _unitOfWork.SaveChangesAsync(cancellationToken);
        }

        return recipients.Count;
    }

    public async Task<IReadOnlyList<PlatformAnnouncementResponseDto>> ListAsync(
        CancellationToken cancellationToken = default)
    {
        var announcements = await _dbContext.PlatformAnnouncements
            .AsNoTracking()
            .OrderByDescending(x => x.CreatedAtUtc)
            .ThenByDescending(x => x.Id)
            .ToListAsync(cancellationToken);

        return announcements.Select(ToDto).ToList();
    }

    /// <summary>
    /// Lojistas que recebem o comunicado. Retorna <see langword="null"/> quando o público é um
    /// lojista específico que não tem loja cadastrada — enviar para um id inexistente criaria
    /// uma campanha vazia que parece bem-sucedida.
    /// </summary>
    private async Task<List<Guid>?> ResolveRecipientsAsync(
        AnnouncementAudience audience,
        Guid? targetSellerUserId,
        CancellationToken cancellationToken)
    {
        var ownerQuery = _dbContext.Stores
            .AsNoTracking()
            .Select(store => store.OwnerUserId)
            .Distinct();

        if (audience == AnnouncementAudience.SpecificSeller)
        {
            if (targetSellerUserId is not Guid target || target == Guid.Empty)
            {
                return null;
            }

            var matches = await ownerQuery
                .Where(ownerId => ownerId == target)
                .ToListAsync(cancellationToken);

            return matches.Count == 0 ? null : matches;
        }

        return await ownerQuery.ToListAsync(cancellationToken);
    }

    private async Task DeliverAsync(
        PlatformAnnouncement announcement,
        List<Guid> recipients,
        CancellationToken cancellationToken)
    {
        var wantsEmail = announcement.Channel is NotificationChannel.Email or NotificationChannel.Both;
        var wantsInbox = announcement.Channel is NotificationChannel.InApp or NotificationChannel.Both;

        if (recipients.Count == 0)
        {
            return;
        }

        // Itens existentes por destinatário: a reentrega não recria o que já foi entregue.
        var occurrenceKeys = recipients
            .Select(recipientId => OccurrenceKey(announcement.Id, recipientId))
            .ToList();

        var existingItems = await _dbContext.SellerInboxItems
            .Where(item => occurrenceKeys.Contains(item.OccurrenceKey))
            .ToListAsync(cancellationToken);

        var existingByRecipient = existingItems
            .GroupBy(item => item.RecipientUserId)
            .ToDictionary(group => group.Key, group => group.First());

        var created = new List<SellerInboxItem>();

        if (wantsInbox)
        {
            foreach (var recipientId in recipients)
            {
                if (existingByRecipient.ContainsKey(recipientId))
                {
                    continue;
                }

                created.Add(new SellerInboxItem
                {
                    RecipientUserId = recipientId,
                    Kind = SellerInboxItemKind.Announcement,
                    Channel = announcement.Channel,
                    Title = announcement.Title,
                    Message = announcement.Message,
                    AnnouncementId = announcement.Id,
                    OccurrenceKey = OccurrenceKey(announcement.Id, recipientId)
                });
            }

            if (created.Count > 0)
            {
                _dbContext.SellerInboxItems.AddRange(created);

                try
                {
                    await _unitOfWork.SaveChangesAsync(cancellationToken);
                }
                catch (DbUpdateException exception)
                {
                    // Uma execução irmã entregou primeiro. O índice único de OccurrenceKey é a
                    // garantia: o item existe, então a entrega não foi perdida.
                    _logger.LogWarning(
                        exception,
                        "{EventType} | Concurrent announcement delivery | AnnouncementId={AnnouncementId}",
                        "PLATFORM_ANNOUNCEMENT_DELIVERY_RACE",
                        announcement.Id);

                    _dbContext.ChangeTracker.Clear();
                    created.Clear();

                    existingItems = await _dbContext.SellerInboxItems
                        .Where(item => occurrenceKeys.Contains(item.OccurrenceKey))
                        .ToListAsync(cancellationToken);
                    existingByRecipient = existingItems
                        .GroupBy(item => item.RecipientUserId)
                        .ToDictionary(group => group.Key, group => group.First());
                }
            }
        }

        if (wantsEmail)
        {
            foreach (var recipientId in recipients)
            {
                // Já enviado: o carimbo fica no item do sininho (canal sininho/ambos).
                if (existingByRecipient.TryGetValue(recipientId, out var existing)
                    && existing.EmailSentAtUtc is not null)
                {
                    continue;
                }

                _backgroundJobClient.Enqueue<SendPlatformAnnouncementEmailJob>(
                    job => job.ExecuteAsync(announcement.Id, recipientId));
            }
        }

        await PushLiveAsync(announcement.Id, created, cancellationToken);
    }

    private async Task PushLiveAsync(
        Guid announcementId,
        IReadOnlyList<SellerInboxItem> items,
        CancellationToken cancellationToken)
    {
        foreach (var item in items)
        {
            try
            {
                await _notifications.PushSellerInboxItemAsync(
                    item.RecipientUserId,
                    item,
                    cancellationToken);
            }
            catch (Exception exception)
            {
                // O item já está no banco; o push é só conveniência. O cliente busca no próximo
                // carregamento da central.
                _logger.LogWarning(
                    exception,
                    "{EventType} | Live push failed | AnnouncementId={AnnouncementId} | RecipientUserId={RecipientUserId}",
                    "PLATFORM_ANNOUNCEMENT_PUSH_FAILED",
                    announcementId,
                    item.RecipientUserId);
            }
        }
    }

    internal static string OccurrenceKey(Guid announcementId, Guid recipientUserId) =>
        $"announcement:{announcementId}:{recipientUserId}";

    private static PlatformAnnouncementResponseDto ToDto(PlatformAnnouncement announcement) => new()
    {
        Id = announcement.Id,
        Title = announcement.Title,
        Message = announcement.Message,
        Channel = announcement.Channel,
        Audience = announcement.Audience,
        TargetSellerUserId = announcement.TargetSellerUserId,
        CreatedByUserId = announcement.CreatedByUserId,
        RecipientCount = announcement.RecipientCount,
        CreatedAtUtc = announcement.CreatedAtUtc
    };
}
