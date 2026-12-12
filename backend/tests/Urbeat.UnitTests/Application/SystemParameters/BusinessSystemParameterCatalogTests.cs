using FluentAssertions;
using Urbeat.Application.SystemParameters;

namespace Urbeat.UnitTests.Application.SystemParameters;

public sealed class BusinessSystemParameterCatalogTests
{
    [Fact]
    public void Keys_ShouldContainExactlyTheBusinessCatalog()
    {
        BusinessSystemParameterCatalog.Keys.Should().BeEquivalentTo(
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
            "Subscription.WarningDays",
            "Subscription.GraceDays",
            "Subscription.DefaultChannel",
            "Payment.MercadoPagoPixExpirationMinutes"
        ]);
    }

    [Theory]
    [InlineData("Jwt.ExpirationMinutes")]
    [InlineData("Password.RequiredLength")]
    [InlineData("Lockout.MaxFailedAccessAttempts")]
    [InlineData("Email.SmtpPort")]
    [InlineData("Email.FromAddress")]
    [InlineData("Url.Asaas")]
    [InlineData("Http.ViaCepTimeoutSeconds")]
    [InlineData("Upload.MaxFileSizeBytes")]
    [InlineData("Payment.Currency")]
    [InlineData("Hangfire.WorkerCount")]
    [InlineData("Cors.AllowAnyOrigin")]
    [InlineData("Cookie.Secure")]
    [InlineData("Order.CodePrefix")]
    [InlineData("Order.CodeLength")]
    [InlineData("Order.CodeChars")]
    [InlineData("Order.CodeMaxAttempts")]
    public void Contains_ShouldRejectTechnicalInfrastructureAndIntegrationKeys(string key)
    {
        BusinessSystemParameterCatalog.Contains(key).Should().BeFalse();
    }

    [Theory]
    [InlineData("Customer.MaxAddresses")]
    [InlineData("Store.DefaultDeliveryFee")]
    [InlineData("Subscription.Description")]
    [InlineData("Payment.MercadoPagoPixExpirationMinutes")]
    public void Contains_ShouldAcceptBusinessKeys(string key)
    {
        BusinessSystemParameterCatalog.Contains(key).Should().BeTrue();
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void Contains_ShouldRejectBlankKeys(string key)
    {
        BusinessSystemParameterCatalog.Contains(key).Should().BeFalse();
    }
}
