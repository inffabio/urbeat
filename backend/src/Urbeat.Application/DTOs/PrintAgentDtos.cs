using System.ComponentModel.DataAnnotations;

namespace Urbeat.Application.DTOs;

/// <summary>
/// What the Android app posts to bind itself to a store. The code is the only thing that proves the
/// seller authorised this device, so it is short-lived and single-use on the server side.
/// </summary>
public sealed class PrintAgentPairRequestDto
{
    // Generation uses an unambiguous alphabet (no I/O/0/1), but validation accepts any letters and
    // digits because the seller may type lowercase; the server normalises to uppercase before hashing.
    [Required]
    [RegularExpression(@"\A[A-Za-z0-9]{6}\z", ErrorMessage = "Informe o código de 6 caracteres exibido no painel.")]
    public string Code { get; set; } = string.Empty;

    [MaxLength(120)]
    public string? DeviceName { get; set; }

    [MaxLength(30)]
    public string? Platform { get; set; }

    [MaxLength(40)]
    public string? AppVersion { get; set; }
}

public sealed class PrintAgentPairResponseDto
{
    /// <summary>Opaque bearer token. Returned exactly once — only its hash is stored.</summary>
    public string Token { get; set; } = string.Empty;

    public Guid DeviceId { get; set; }

    public Guid StoreId { get; set; }

    public string DeviceName { get; set; } = string.Empty;

    /// <summary>
    /// The store's printer transport, so the phone can ask for the Android permission it will need
    /// while the screen is still in front of the seller — by the time the agent prints, there is no
    /// one at the screen to answer a permission dialog. Null when the store has no printer row.
    /// </summary>
    public string? ConnectionType { get; set; }
}

/// <summary>A job handed to the agent under a lease. The bytes are final: the app prints them as-is.</summary>
public sealed class PrintAgentClaimedJobDto
{
    /// <summary>Server-side job key; also the id the agent echoes on the ack.</summary>
    public long Cursor { get; set; }

    public Guid OrderId { get; set; }

    public string OrderCode { get; set; } = string.Empty;

    public int AcceptanceSequence { get; set; }

    public int AttemptCount { get; set; }

    /// <summary>Proves this claim on the ack; a stale lease carries an old token and is rejected.</summary>
    public string ClaimToken { get; set; } = string.Empty;

    public DateTime ClaimedUntilUtc { get; set; }

    /// <summary>ESC/POS bytes, base64. Rendered on the server so retries re-send the same ticket.</summary>
    public string PayloadBase64 { get; set; } = string.Empty;

    /// <summary>Lowercase hex SHA-256 of the decoded bytes, so the app can verify the transfer.</summary>
    public string PayloadSha256 { get; set; } = string.Empty;

    /// <summary>Frozen printer target (name, transport, address, port), for the app's transport choice.</summary>
    public string? TargetSnapshotJson { get; set; }
}

public sealed class PrintAgentAckRequestDto
{
    [Required]
    [MaxLength(64)]
    public string ClaimToken { get; set; } = string.Empty;

    /// <summary><c>completed</c>, <c>failed</c> or <c>ambiguous</c> (printer outcome unknown).</summary>
    [Required]
    [RegularExpression(@"\A(completed|failed|ambiguous)\z")]
    public string Outcome { get; set; } = "completed";

    [MaxLength(500)]
    public string? Message { get; set; }

    [MaxLength(320)]
    public string? OperationKey { get; set; }
}

public enum PrintAgentAckOutcome
{
    Accepted = 0,

    /// <summary>The job does not belong to this device's store (or does not exist).</summary>
    NotFound = 1,

    /// <summary>The claim token is unknown or the lease already expired and was released.</summary>
    StaleClaim = 2
}

public sealed class PrintAgentAckResult
{
    public PrintAgentAckOutcome Outcome { get; set; }

    /// <summary>Final server-side status of the job (<c>completed</c>, <c>failed</c>, <c>ambiguous</c>).</summary>
    public string Status { get; set; } = string.Empty;
}

public sealed class PrintAgentHeartbeatRequestDto
{
    [MaxLength(40)]
    public string? AppVersion { get; set; }
}

/// <summary>Issued to the seller dashboard so the Android app can be paired.</summary>
public sealed class PrintAgentPairingCodeResponseDto
{
    public string Code { get; set; } = string.Empty;

    public DateTime ExpiresAtUtc { get; set; }
}

/// <summary>Pairing state shown on the dashboard, plus whether the device is polling right now.</summary>
public sealed class PrintAgentStatusResponseDto
{
    public bool Paired { get; set; }

    public string? DeviceName { get; set; }

    public string? Platform { get; set; }

    public string? AppVersion { get; set; }

    public DateTime? LastSeenAtUtc { get; set; }

    /// <summary>True when the device reported activity inside the heartbeat window.</summary>
    public bool IsOnline { get; set; }
}

/// <summary>
/// Server-agent jobs the phone could not print. They are terminal on the device side — the agent only
/// claims Pending jobs — so the seller is the one who decides to reprint them.
/// </summary>
public sealed class PrintAgentAttentionResponseDto
{
    public List<PrintAgentAttentionJobDto> Items { get; set; } = [];
}

public sealed class PrintAgentAttentionJobDto
{
    /// <summary>Server-side job key; also the id used by the reprint route.</summary>
    public long Cursor { get; set; }

    public Guid OrderId { get; set; }

    public string OrderCode { get; set; } = string.Empty;

    /// <summary><c>failed</c> (the printer certainly did not print) or <c>ambiguous</c> (unknown).</summary>
    public string Status { get; set; } = string.Empty;

    public int AttemptCount { get; set; }

    public string? LastError { get; set; }

    public DateTime AcceptedAtUtc { get; set; }

    public DateTime? UpdatedAtUtc { get; set; }
}

/// <summary>A reprint queued for the tablet after the seller acted on a failed/ambiguous ticket.</summary>
public sealed class PrintAgentReprintResponseDto
{
    /// <summary>Cursor of the new pending job; the paired device claims it on its next poll.</summary>
    public long Cursor { get; set; }
}

public enum PrintAgentReprintOutcome
{
    /// <summary>A pending reprint for this order is waiting for the device (new or already queued).</summary>
    Queued = 0,

    /// <summary>The job does not exist, belongs to another store, or is not failed/ambiguous.</summary>
    NotFound = 1,

    /// <summary>The store has no printer configuration any more, so there is nothing to print to.</summary>
    PrinterNotConfigured = 2,

    /// <summary>
    /// The newest reprint of this order was confirmed by the device, so the customer already has the
    /// ticket. Queuing another copy would duplicate it on the counter.
    /// </summary>
    AlreadyPrinted = 3
}

public sealed class PrintAgentReprintResult
{
    public PrintAgentReprintOutcome Outcome { get; set; }

    /// <summary>Cursor of the pending reprint, valid when <see cref="Outcome"/> is <c>Queued</c>.</summary>
    public long Cursor { get; set; }
}
