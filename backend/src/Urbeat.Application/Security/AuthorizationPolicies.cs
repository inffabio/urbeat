namespace Urbeat.Application.Security;

public static class AuthorizationPolicies
{
    public const string AdminOnly = nameof(AdminOnly);

    public const string SellerOnly = nameof(SellerOnly);

    public const string CustomerOnly = nameof(CustomerOnly);

    /// <summary>
    /// Store-scoped operations. A seller session keeps the historical ownership behaviour; an
    /// administrator only passes when a valid, matching server-side store context is attached.
    /// </summary>
    public const string StoreAccess = nameof(StoreAccess);

    /// <summary>
    /// A paired Android print agent. The scheme is pinned on the policy so a seller or customer JWT
    /// can never satisfy it, and the device token can never satisfy a user policy.
    /// </summary>
    public const string PrintAgentOnly = nameof(PrintAgentOnly);
}
