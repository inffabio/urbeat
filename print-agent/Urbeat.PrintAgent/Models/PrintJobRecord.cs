namespace Urbeat.PrintAgent.Models;

public sealed class PrintJobRecord
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");

    public string Status { get; set; } = "unknown";

    public string? JobId { get; set; }

    public string PrinterName { get; set; } = string.Empty;

    public string ProfileId { get; set; } = string.Empty;

    /// <summary>
    /// Effective paper width the raw text was laid out for. Persisted so a retry reports the same
    /// width even though it replays the stored text instead of re-rendering it.
    /// </summary>
    public string PaperWidth { get; set; } = string.Empty;

    public string Kind { get; set; } = string.Empty;

    public string OperationKey { get; set; } = string.Empty;

    public string CreatedAtUtc { get; set; } = string.Empty;

    public string Message { get; set; } = string.Empty;

    public string RawText { get; set; } = string.Empty;

    public int AttemptCount { get; set; } = 1;
}
