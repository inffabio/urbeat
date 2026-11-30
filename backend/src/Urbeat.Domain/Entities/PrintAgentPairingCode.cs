namespace Urbeat.Domain.Entities;

/// <summary>
/// Short-lived code the seller reads off the dashboard and types into the Android app. The code is
/// stored hashed and single-use; it is the only thing that can bind a new device to a store, so it
/// must expire fast and never be reusable.
/// </summary>
public sealed class PrintAgentPairingCode : BaseEntity
{
    public Guid StoreId { get; set; }

    public Guid SellerUserId { get; set; }

    /// <summary>Versioned digest of the 6-character code, produced by <c>ITokenHasher</c>.</summary>
    public string CodeHash { get; set; } = string.Empty;

    public DateTime ExpiresAtUtc { get; set; }

    /// <summary>Set on first successful use. A consumed code is rejected forever after.</summary>
    public DateTime? ConsumedAtUtc { get; set; }
}
