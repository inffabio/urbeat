using Hangfire;
using Microsoft.Extensions.Logging;
using Urbeat.Application.Interfaces;
using Urbeat.Infrastructure.Hangfire;

namespace Urbeat.Infrastructure.Jobs;

/// <summary>
/// Wakes up the watchdog that tells a store its paired phone stopped printing. Recurring rather
/// than per-request because the evidence (silence on the job queue) only exists on the server.
/// </summary>
[Queue(HangfireQueues.Business)]
// The dedupe in the watch service is read-then-write and the alert type is deliberately outside the
// unique index, so two overlapping runs could both insert for the same outage. The lock also keeps a
// run that is slow on a busy database from stacking behind the next five-minute tick.
[DisableConcurrentExecution(timeoutInSeconds: 60)]
public sealed class PrintAgentOfflineWatchJob
{
    private readonly IPrintAgentWatchService _watchService;
    private readonly ILogger<PrintAgentOfflineWatchJob> _logger;
    private readonly TimeProvider _timeProvider;

    public PrintAgentOfflineWatchJob(
        IPrintAgentWatchService watchService,
        ILogger<PrintAgentOfflineWatchJob> logger,
        TimeProvider timeProvider)
    {
        _watchService = watchService;
        _logger = logger;
        _timeProvider = timeProvider;
    }

    public async Task ExecuteAsync()
    {
        var alerts = await _watchService.AlertOfflineAgentsAsync();
        _logger.LogInformation(
            "Print agent offline watch executed at {ExecutedAtUtc}: {AlertCount} alert(s).",
            _timeProvider.GetUtcNow().UtcDateTime,
            alerts);
    }
}
