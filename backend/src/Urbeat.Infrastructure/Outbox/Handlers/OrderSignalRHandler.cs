using Urbeat.Application.Interfaces;
using Urbeat.Application.Outbox;
using Urbeat.Domain.Entities;
using Microsoft.Extensions.Logging;

namespace Urbeat.Infrastructure.Outbox.Handlers;

/// <summary>
/// Best-effort live SignalR push for order status changes.
///
/// The customer push is source-independent: seller, payment webhook, mock Pix and delivery route
/// transitions all reach the customer's live tracking. The seller push keeps its own source rule.
///
/// SignalR has no server-side idempotency key, so delivery is at-least-once. A crash after the push
/// but before the message is marked processed (or a claim re-acquisition after lock expiry) can
/// deliver the same live event more than once. Clients must tolerate duplicates; the durable
/// notification rows and the existing list/polling endpoint remain the authoritative source of
/// truth. We therefore do NOT record a delivery marker here — doing so would falsely imply
/// exactly-once and could suppress a legitimate retry.
///
/// Because the durable rows/endpoints are authoritative, a live push that cannot be delivered is
/// treated as best-effort: the failure is logged and the handler reports success so the underlying
/// order/event outbox processing completes instead of leaving the message Failed on retries.
/// </summary>
public sealed class OrderSignalRHandler : IOutboxEventHandler
{
    private readonly INotificationService _notificationService;
    private readonly ILogger<OrderSignalRHandler> _logger;

    public OrderSignalRHandler(INotificationService notificationService, ILogger<OrderSignalRHandler> logger)
    {
        _notificationService = notificationService;
        _logger = logger;
    }

    public IReadOnlyCollection<string> SupportedTypes => new[] { OutboxEventTypes.OrderStatusChanged };

    public async Task<OutboxProcessingResult> HandleAsync(OutboxMessage message, CancellationToken cancellationToken = default)
    {
        var evt = OutboxPayloadSerializer.Deserialize<OrderStatusChangedEvent>(message.Payload);

        // Every status change (seller, payment webhook, mock Pix, delivery route/link) must reach
        // the customer's live tracking. The customer hub pushes by user id, so the source is only
        // relevant to decide whether the seller also receives the event.
        var delivered = await _notificationService.NotifyCustomerOrderStatusUpdatedAsync(
            evt.CustomerUserId,
            evt.OrderId,
            evt.Code,
            evt.NewStatus,
            evt.ChangedAtUtc,
            cancellationToken);

        if (!delivered)
        {
            _logger.LogWarning(
                "SignalR live push not delivered; skipping as best-effort | CustomerUserId={CustomerUserId} | OrderId={OrderId} | Code={Code} | NewStatus={NewStatus}",
                evt.CustomerUserId, evt.OrderId, evt.Code, evt.NewStatus);
        }

        // "Driver" is a delivery-route transition and "Customer" is the delivery confirmation:
        // both change what the seller board may do with the card, so both reach it live.
        if ((string.Equals(evt.Source, "Driver", StringComparison.OrdinalIgnoreCase)
                || string.Equals(evt.Source, "Customer", StringComparison.OrdinalIgnoreCase))
            && evt.SellerUserId != Guid.Empty)
        {
            var sellerDelivered = await _notificationService.NotifySellerOrderStatusUpdatedAsync(
                evt.SellerUserId,
                evt.OrderId,
                evt.Code,
                evt.NewStatus,
                evt.ChangedAtUtc,
                cancellationToken);

            if (!sellerDelivered)
            {
                _logger.LogWarning(
                    "Seller SignalR live push not delivered; skipping as best-effort | SellerUserId={SellerUserId} | OrderId={OrderId}",
                    evt.SellerUserId, evt.OrderId);
            }
        }

        return OutboxProcessingResult.Ok();
    }
}
