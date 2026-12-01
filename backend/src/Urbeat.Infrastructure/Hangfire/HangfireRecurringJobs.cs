using Hangfire;
using Urbeat.Infrastructure.Jobs;

namespace Urbeat.Infrastructure.Hangfire;

/// <summary>
/// Registers the recurring jobs owned by the business worker. Only one logical scheduler role may
/// call this method; <see cref="TryRegisterBusinessJobs"/> returns <c>false</c> for every other role.
/// </summary>
public static class HangfireRecurringJobs
{
    public const string OperationalHeartbeatJobId = "operational-heartbeat";
    public const string SellerSubscriptionNotificationJobId = "seller-subscription-notifications";
    public const string RolePromotionEmailRecoveryJobId = "role-promotion-email-recovery";
    public const string PrintAgentOfflineWatchJobId = "print-agent-offline-watch";

    public static bool IsRecurringScheduler(HangfireRole role) =>
        role is HangfireRole.Business or HangfireRole.All;

    /// <summary>
    /// Upserts the recurring jobs when <paramref name="role"/> is the designated scheduler.
    /// Hangfire's <c>AddOrUpdate</c> is idempotent by recurring-job id, so restarting the business
    /// worker (or scaling more than one business instance) never creates duplicate definitions.
    /// </summary>
    public static bool TryRegisterBusinessJobs(IRecurringJobManager manager, HangfireRole role)
    {
        ArgumentNullException.ThrowIfNull(manager);

        if (!IsRecurringScheduler(role))
        {
            return false;
        }

#pragma warning disable CS0618 // QueueName remains the supported way to pin a recurring job queue in Hangfire 1.8.
        manager.AddOrUpdate<OperationalHeartbeatJob>(
            OperationalHeartbeatJobId,
            job => job.ExecuteAsync(),
            Cron.Hourly,
            new RecurringJobOptions { QueueName = HangfireQueues.Business });

        // 11:00 UTC = 08:00 em America/Sao_Paulo: o lembrete chega no começo do dia
        // útil, com a data de vencimento já calculada no fuso oficial.
        manager.AddOrUpdate<SellerSubscriptionNotificationJob>(
            SellerSubscriptionNotificationJobId,
            job => job.ExecuteAsync(),
            "0 11 * * *",
            new RecurringJobOptions { QueueName = HangfireQueues.Business });

        // Every minute: re-enqueue promotion e-mails whose original enqueue was lost between the
        // database commit and the Hangfire call. The grace period inside the job prevents duplicates
        // on the normal path. The enqueued delivery job runs on the communications queue.
        manager.AddOrUpdate<RolePromotionEmailRecoveryJob>(
            RolePromotionEmailRecoveryJobId,
            job => job.ExecuteAsync(),
            Cron.Minutely(),
            new RecurringJobOptions { QueueName = HangfireQueues.Business });

        // Every five minutes: a paired phone that stopped polling is how a silent printing outage
        // looks from the server. The ten-minute grace inside the watcher keeps a restart or a Wi-Fi
        // rejoin from alerting; this cadence bounds how late the seller hears about a real death.
        manager.AddOrUpdate<PrintAgentOfflineWatchJob>(
            PrintAgentOfflineWatchJobId,
            job => job.ExecuteAsync(),
            Cron.MinuteInterval(5),
            new RecurringJobOptions { QueueName = HangfireQueues.Business });
#pragma warning restore CS0618

        return true;
    }
}
