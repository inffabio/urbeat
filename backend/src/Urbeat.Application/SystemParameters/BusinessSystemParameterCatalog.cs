namespace Urbeat.Application.SystemParameters;

/// <summary>
/// Authoritative allowlist of the system parameter keys that the platform
/// business settings screen may read and edit.
/// <para>
/// Technical, infrastructure, security and integration parameters (for example
/// <c>Security</c>/<c>Jwt</c>, SMTP, URLs, HTTP resilience, uploads, payment
/// gateway internals, Hangfire and CORS) are intentionally absent. They remain
/// in the database and available to <c>SystemParameterService</c>, but are
/// neither listed nor writable through the business settings endpoints.
/// </para>
/// <para>
/// Deliberate exception: <c>Payment.MercadoPagoPixExpirationMinutes</c> is
/// exposed so the validity of the subscription PIX can be adjusted without a
/// deploy. It is validated against the gateway range and 0 restores the
/// gateway default, so it is an operational knob, not a credential.
/// </para>
/// </summary>
public static class BusinessSystemParameterCatalog
{
    /// <summary>Keys exposed by the business settings endpoints, in display order.</summary>
    public static readonly string[] Keys =
    [
        "Customer.MaxAddresses",
        "Order.DefaultPageSize",
        "Order.MaxPageSize",
        "Notification.MaxReturned",
        "Store.DefaultDeliveryFee",
        "Store.DefaultMinimumOrderValue",
        "Subscription.DueSoonDays",
        "Subscription.DefaultBillingCycleDays",
        "Subscription.BillingType",
        "Subscription.Cycle",
        "Subscription.Description",
        SystemParameterCatalog.SubscriptionWarningDaysKey,
        SystemParameterCatalog.SubscriptionGraceDaysKey,
        SystemParameterCatalog.SubscriptionDefaultChannelKey,
        SystemParameterCatalog.MercadoPagoPixExpirationMinutesKey
    ];

    private static readonly HashSet<string> KeySet = new(Keys, StringComparer.Ordinal);

    public static bool Contains(string? key) =>
        !string.IsNullOrWhiteSpace(key) && KeySet.Contains(key);
}
