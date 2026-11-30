using Urbeat.Application.Interfaces;
using Urbeat.Application.Outbox;
using Urbeat.Domain.Entities;
using Microsoft.Extensions.Logging;

namespace Urbeat.Infrastructure.Outbox.Handlers;

/// <summary>
/// Best-effort print delivery for a newly created order.
///
/// Printing is driven by the <see cref="OrderPrintJob"/> rows written when the seller accepts the
/// order: ServerAgent rows are claimed by the paired Android print agent
/// (<c>frontend/plugins/urbeat-native-print</c>) through <c>POST /api/print-agent/jobs/next</c>,
/// Browser rows are listed to the seller dashboard through
/// <c>GET /api/seller/printing/jobs</c>. This handler delivers nothing itself: it logs the skip at
/// warning level and reports success so the durable outbox message is processed (marked complete)
/// instead of becoming Failed and blocking the order/event pipeline.
/// </summary>
public sealed class PrintHandler : IOutboxEventHandler
{
    private readonly ILogger<PrintHandler> _logger;

    public PrintHandler(ILogger<PrintHandler> logger)
    {
        _logger = logger;
    }

    public IReadOnlyCollection<string> SupportedTypes => new[] { OutboxEventTypes.OrderCreated };

    public Task<OutboxProcessingResult> HandleAsync(OutboxMessage message, CancellationToken cancellationToken = default)
    {
        var evt = OutboxPayloadSerializer.Deserialize<OrderCreatedEvent>(message.Payload);
        var jobKey = $"order:{evt.OrderId}";

        _logger.LogWarning(
            "Print delivery skipped as best-effort | OrderId={OrderId} | Code={Code} | JobKey={JobKey} | Reason={Reason}",
            evt.OrderId, evt.Code, jobKey, "No backend-to-print-agent delivery channel is available.");

        return Task.FromResult(OutboxProcessingResult.Ok());
    }
}
