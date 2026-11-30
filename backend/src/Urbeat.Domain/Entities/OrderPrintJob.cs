namespace Urbeat.Domain.Entities;

/// <summary>
/// Durable server-side record of an order acceptance that requires local printing. The dashboard
/// reads pending jobs from this table after a reload/reconnect, so recovery does not depend on a
/// browser-local watermark. <see cref="Cursor"/> is a database-generated, monotonically increasing
/// pagination cursor.
/// </summary>
/// <remarks>
/// One row is consumed by exactly one delivery channel. <see cref="DeliveryChannel"/> is fixed when
/// the job is created from the store's printer configuration, so a job written for the Android agent
/// is never also listed to the dashboard queue (and vice versa) — that split is what keeps a store
/// from printing the same ticket twice once both paths exist.
/// </remarks>
public sealed class OrderPrintJob
{
    public long Cursor { get; set; }

    public Guid OrderId { get; set; }

    public Guid StoreId { get; set; }

    public Guid SellerUserId { get; set; }

    public string Code { get; set; } = string.Empty;

    public int AcceptanceSequence { get; set; }

    public DateTime AcceptedAtUtc { get; set; }

    public OrderPrintJobStatus Status { get; set; } = OrderPrintJobStatus.Pending;

    public int AttemptCount { get; set; }

    public string? LastError { get; set; }

    public string? LastOperationKey { get; set; }

    public DateTime? LastAttemptAtUtc { get; set; }

    public DateTime? CompletedAtUtc { get; set; }

    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;

    public DateTime? UpdatedAtUtc { get; set; }

    /// <summary>
    /// Which client owns this job. Fixed at creation: <see cref="PrintDeliveryChannel.Browser"/> jobs
    /// are listed to the dashboard, <see cref="PrintDeliveryChannel.ServerAgent"/> jobs are claimed by
    /// the Android print agent.
    /// </summary>
    public PrintDeliveryChannel DeliveryChannel { get; set; } = PrintDeliveryChannel.Browser;

    /// <summary>
    /// Frozen copy of the printer target and layout settings the ticket was built with. The agent is
    /// authoritative-free: it prints exactly these bytes, so a seller editing the printer settings
    /// after acceptance cannot retroactively change a queued ticket.
    /// </summary>
    public string? TargetSnapshotJson { get; set; }

    /// <summary>
    /// ESC/POS bytes rendered for the agent at first claim. Null for browser jobs, which render on
    /// the client. Persisting the bytes means a retry re-sends the same payload instead of
    /// re-rendering a ticket whose order may have changed in the meantime.
    /// </summary>
    public byte[]? Payload { get; set; }

    /// <summary>Lowercase hex SHA-256 of <see cref="Payload"/>, sent to the agent for verification.</summary>
    public string? PayloadSha256 { get; set; }

    /// <summary>Device that currently holds the claim. Cleared when the agent acks or the lease expires.</summary>
    public Guid? ClaimedByDeviceId { get; set; }

    /// <summary>
    /// Opaque claim secret the agent must echo on the ack. A job cannot be completed by a device the
    /// server did not hand it to, and a stale ack from a previous lease is rejected.
    /// </summary>
    public string? ClaimToken { get; set; }

    /// <summary>
    /// Lease deadline. A job still <see cref="OrderPrintJobStatus.Claimed"/> past this instant is
    /// released back to Pending: the server has no evidence the printer wrote anything, so it is a
    /// retry. Ambiguous is only ever declared by an explicit ack from the device.
    /// </summary>
    public DateTime? ClaimedUntilUtc { get; set; }

    /// <summary>
    /// True for a seller-requested reprint of an already completed order. Reprints are exempt from
    /// the one-job-per-order uniqueness so an order can be printed more than once on purpose.
    /// </summary>
    public bool IsReprint { get; set; }
}

public enum OrderPrintJobStatus
{
    Pending = 0,
    Completed = 1,

    /// <summary>
    /// The local agent crashed around the spooler call. Physical printing may or may not have
    /// happened; this state must not be retried automatically.
    /// </summary>
    Ambiguous = 2,

    /// <summary>
    /// Handed to a print agent under a lease. The bytes have not been written yet by definition —
    /// the agent only acks after the printer accepted them.
    /// </summary>
    Claimed = 3,

    /// <summary>
    /// Terminal failure the agent reported (printer off, paper out, wrong address). Not retried
    /// automatically; the seller decides whether to fix the printer and reprint.
    /// </summary>
    Failed = 4
}

/// <summary>Which client consumes a print job.</summary>
public enum PrintDeliveryChannel
{
    /// <summary>The seller dashboard renders and prints in the browser/native app.</summary>
    Browser = 0,

    /// <summary>An Android print agent claims the job and writes the ESC/POS bytes itself.</summary>
    ServerAgent = 1
}
