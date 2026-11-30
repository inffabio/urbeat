namespace Urbeat.Application.Security;

/// <summary>
/// Names shared by the Android print agent contract: the authentication scheme that accepts the
/// opaque device token (never a JWT — the device is not a user session) and the claim that carries
/// the store the server resolved from that token.
/// </summary>
public static class PrintAgentAuthentication
{
    /// <summary>Scheme registered by the WebApi that authenticates a paired device by bearer token.</summary>
    public const string Scheme = "PrintAgent";

    /// <summary>
    /// Store scope of an authenticated device. Resolved server-side from the device row, never from
    /// anything the app sends: a compromised phone can only ever see its own store.
    /// </summary>
    public const string StoreIdClaim = "print_agent_store_id";
}
