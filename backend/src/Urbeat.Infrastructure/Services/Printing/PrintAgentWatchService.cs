using Microsoft.EntityFrameworkCore;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.Infrastructure.Services.Printing;

/// <summary>
/// Turns "the paired phone stopped polling" into a durable seller notification.
///
/// The phone claims its next job every few seconds while it is alive, so silence is the only
/// evidence the server gets when the process dies. The dashboard has its own warning
/// (<c>printerWarning</c>), but it only exists while the seller is looking at the panel — this is
/// what survives a closed screen, a locked tablet or a seller who never opens the dashboard.
/// </summary>
public sealed class PrintAgentWatchService : IPrintAgentWatchService
{
    /// <summary>
    /// How long the phone must be silent before it counts as down. The dashboard uses two minutes
    /// to flip its status dot; a restart, a Wi-Fi rejoin or a brief Doze delay fits under ten, and
    /// alerting on those would train the seller to ignore the warning.
    /// </summary>
    internal static readonly TimeSpan OfflineGrace = TimeSpan.FromMinutes(10);

    private const string OfflineTitle = "Impressão automática parou";

    private readonly ApplicationDbContext _dbContext;
    private readonly INotificationService _notificationService;
    private readonly TimeProvider _timeProvider;

    public PrintAgentWatchService(
        ApplicationDbContext dbContext,
        INotificationService notificationService,
        TimeProvider timeProvider)
    {
        _dbContext = dbContext;
        _notificationService = notificationService;
        _timeProvider = timeProvider;
    }

    public async Task<int> AlertOfflineAgentsAsync(CancellationToken cancellationToken = default)
    {
        var now = _timeProvider.GetUtcNow().UtcDateTime;
        var cutoff = now.Subtract(OfflineGrace);

        // Only the phone channel matters here: when the store prints from the dashboard, an offline
        // phone is irrelevant and the seller would get an alert for a warning nobody needs.
        var candidates = await (
            from device in _dbContext.PrintAgentDevices.AsNoTracking()
            join config in _dbContext.StorePrinterConfigs.AsNoTracking() on device.StoreId equals config.StoreId
            where device.RevokedAtUtc == null
                && config.AutoPrint
                && config.DeliveryMode == "server-agent"
                && (device.LastSeenAtUtc == null || device.LastSeenAtUtc < cutoff)
            select new
            {
                device.Id,
                device.StoreId,
                device.Name,
                device.LastSeenAtUtc,
                SellerUserId = _dbContext.Stores
                    .Where(store => store.Id == device.StoreId)
                    .Select(store => (Guid?)store.OwnerUserId)
                    .FirstOrDefault()
            })
            .ToListAsync(cancellationToken);

        var alerted = 0;
        foreach (var candidate in candidates)
        {
            // A notification addressed to nobody is a silently lost alert, and worse, it would keep
            // the episode "already alerted" for a device that later gets a real owner.
            if (candidate.SellerUserId is null || candidate.SellerUserId.Value == Guid.Empty) continue;

            if (await HasAlertForThisOutageAsync(candidate.SellerUserId.Value, candidate.LastSeenAtUtc, cancellationToken))
            {
                continue;
            }

            var notification = new Notification
            {
                RecipientUserId = candidate.SellerUserId.Value,
                // No order is involved: the alert is about the printing channel, and pointing it at
                // an arbitrary order would make the dashboard open the wrong ticket.
                OrderId = Guid.Empty,
                Type = NotificationType.PrintAgentOffline,
                Title = OfflineTitle,
                Message = BuildMessage(candidate.Name, candidate.LastSeenAtUtc),
                IsRead = false
            };

            _dbContext.Notifications.Add(notification);
            await _dbContext.SaveChangesAsync(cancellationToken);

            // The row above is the durable record; the live push is best-effort. A failed push must
            // not leave the alert half-written, so it is awaited after the commit and its result is
            // deliberately ignored — the seller sees the notification on the next dashboard load.
            await _notificationService.PushSellerNotificationAsync(
                candidate.SellerUserId.Value, notification, cancellationToken);

            alerted++;
        }

        return alerted;
    }

    /// <summary>
    /// One alert per outage. The last contact is the episode boundary: a notification created after
    /// it belongs to this outage, and a phone that reconnects rewrites <c>LastSeenAtUtc</c>, which
    /// makes every older alert irrelevant to the next one.
    ///
    /// <para>The comparison mixes two clocks on purpose: <c>CreatedAtUtc</c> is the entity's wall
    /// clock (<see cref="BaseEntity"/> assigns it in the constructor) while <c>LastSeenAtUtc</c>
    /// comes from <see cref="TimeProvider"/>. The margin between them is the grace period — minutes —
    /// so second-level skew cannot flip the answer.</para>
    /// </summary>
    private Task<bool> HasAlertForThisOutageAsync(
        Guid sellerUserId,
        DateTime? lastSeenAtUtc,
        CancellationToken cancellationToken)
    {
        // A device that never checked in has no episode boundary to compare against: the first
        // pairing before the phone's first poll is not an outage, and a row created long ago without
        // a single contact is better handled by unpairing than by a new alert every ten minutes.
        if (lastSeenAtUtc is null) return Task.FromResult(true);

        return _dbContext.Notifications
            .AsNoTracking()
            .AnyAsync(
                x => x.RecipientUserId == sellerUserId
                    && x.Type == NotificationType.PrintAgentOffline
                    && x.CreatedAtUtc >= lastSeenAtUtc.Value,
                cancellationToken);
    }

    private static string BuildMessage(string deviceName, DateTime? lastSeenAtUtc)
    {
        var name = string.IsNullOrWhiteSpace(deviceName) ? "O celular pareado" : $"O celular \"{deviceName}\"";
        var lastSeen = lastSeenAtUtc is null
            ? "sem contato registrado"
            : $"sem contato desde {FormatSaoPaulo(lastSeenAtUtc.Value)}";

        return $"{name} parou de responder ({lastSeen}). Os pedidos aceitos não estão saindo no papel. Confira o aparelho na tela de impressão.";
    }

    /// <summary>Business clock, like every timestamp the seller reads: UTC is stored, São Paulo is shown.</summary>
    private static string FormatSaoPaulo(DateTime utc)
    {
        var local = TimeZoneInfo.ConvertTimeFromUtc(
            DateTime.SpecifyKind(utc, DateTimeKind.Utc), SaoPauloCalendar.TimeZone);
        return local.ToString("dd/MM 'às' HH:mm", System.Globalization.CultureInfo.InvariantCulture);
    }
}
