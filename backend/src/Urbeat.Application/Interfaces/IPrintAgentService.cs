using Urbeat.Application.DTOs;

namespace Urbeat.Application.Interfaces;

/// <summary>
/// Pairing, claiming and acknowledgement of the Android print agent. The device half runs on an
/// opaque device token; the seller half runs on the dashboard session and only ever touches the
/// seller's own store.
/// </summary>
public interface IPrintAgentService
{
    // ---- Seller (dashboard) -------------------------------------------------------------------

    /// <summary>Issues a single-use pairing code for the seller's store; null when the seller has no store.</summary>
    Task<PrintAgentPairingCodeResponseDto?> CreatePairingCodeAsync(
        Guid sellerUserId,
        CancellationToken cancellationToken = default);

    /// <summary>Current pairing state of the seller's store; null when the seller has no store.</summary>
    Task<PrintAgentStatusResponseDto?> GetStatusAsync(
        Guid sellerUserId,
        CancellationToken cancellationToken = default);

    /// <summary>Revokes the paired device and releases the jobs it still held; false when there is no store.</summary>
    Task<bool> UnpairAsync(Guid sellerUserId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Jobs the agent reported as failed or ambiguous. They never return to the device on their own —
    /// printing again is an explicit seller decision, made through <see cref="ReprintAsync"/>.
    /// Null when the seller has no store.
    /// </summary>
    Task<PrintAgentAttentionResponseDto?> ListAttentionJobsAsync(
        Guid sellerUserId,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Queues a fresh job for a failed/ambiguous ticket, rendered from the store's current printer
    /// settings (so a corrected address is picked up). The source job is left untouched as history.
    /// </summary>
    Task<PrintAgentReprintResult> ReprintAsync(
        Guid sellerUserId,
        long cursor,
        CancellationToken cancellationToken = default);

    // ---- Device (Android app) -----------------------------------------------------------------

    /// <summary>
    /// Exchanges a pairing code for a device token. Returns null for an unknown, expired or already
    /// consumed code. A second device replaces the previous one (one agent per store).
    /// </summary>
    Task<PrintAgentPairResponseDto?> PairAsync(
        PrintAgentPairRequestDto request,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Claims the next pending server-agent job for the device's store, or null when there is none.
    /// Renders the payload on the spot when the job was stored without bytes.
    /// </summary>
    Task<PrintAgentClaimedJobDto?> ClaimNextJobAsync(
        Guid deviceId,
        Guid storeId,
        CancellationToken cancellationToken = default);

    /// <summary>Records the printing outcome. Unknown, foreign or already-released claims are rejected.</summary>
    Task<PrintAgentAckResult> AcknowledgeAsync(
        Guid deviceId,
        Guid storeId,
        long cursor,
        PrintAgentAckRequestDto request,
        CancellationToken cancellationToken = default);

    /// <summary>Refreshes the device's presence; false when the device is no longer paired.</summary>
    Task<bool> HeartbeatAsync(
        Guid deviceId,
        Guid storeId,
        PrintAgentHeartbeatRequestDto request,
        CancellationToken cancellationToken = default);
}
