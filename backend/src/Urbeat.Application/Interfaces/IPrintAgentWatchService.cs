namespace Urbeat.Application.Interfaces;

/// <summary>
/// Watches the paired Android print agent on behalf of the store. The phone can die silently while
/// the store keeps accepting orders, so someone has to notice that the channel the store chose is
/// no longer answering — the dashboard cannot be trusted to be open at that moment.
/// </summary>
public interface IPrintAgentWatchService
{
    /// <summary>
    /// Alerts each store whose paired phone stopped polling the job queue, once per outage.
    /// Reconnecting clears the episode: the next outage after a fresh contact alerts again.
    /// </summary>
    Task<int> AlertOfflineAgentsAsync(CancellationToken cancellationToken = default);
}
