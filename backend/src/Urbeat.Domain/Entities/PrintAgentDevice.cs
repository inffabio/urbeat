namespace Urbeat.Domain.Entities;

/// <summary>
/// A paired Android print agent. The device holds an opaque bearer token; only its hash is stored
/// here, so a database leak does not hand out working credentials. One device per store: pairing a
/// new phone rotates the token and revokes the previous pairing.
/// </summary>
public sealed class PrintAgentDevice : BaseEntity
{
    public Guid StoreId { get; set; }

    /// <summary>Name the seller typed on pairing ("Celular da cozinha"), shown on the dashboard.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>Versioned digest produced by <c>ITokenHasher</c>. The raw token is never persisted.</summary>
    public string TokenHash { get; set; } = string.Empty;

    /// <summary>Free-form platform tag reported by the app ("android").</summary>
    public string? Platform { get; set; }

    public string? AppVersion { get; set; }

    public DateTime? LastSeenAtUtc { get; set; }

    /// <summary>Set when the seller unpairs or a new device replaces this one. A revoked device can no longer claim.</summary>
    public DateTime? RevokedAtUtc { get; set; }
}
