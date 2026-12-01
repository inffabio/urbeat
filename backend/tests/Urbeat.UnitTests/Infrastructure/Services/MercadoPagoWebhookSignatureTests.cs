using System.Security.Cryptography;
using System.Text;
using FluentAssertions;
using Urbeat.Infrastructure.Services.Payments;
using Xunit;

namespace Urbeat.UnitTests.Infrastructure.Services;

public sealed class MercadoPagoWebhookSignatureTests
{
    private const string Secret = "webhooks-secret-for-tests";

    [Fact]
    public void IsValid_ShouldAcceptSignatureBuiltWithTheDocumentedManifest()
    {
        var dataId = "123456789";
        var requestId = "req-abc";
        var ts = "1765000000";
        var signature = Sign(dataId, requestId, ts, Secret);

        var valid = MercadoPagoWebhookSignature.IsValid(
            $"ts={ts},v1={signature}",
            requestId,
            dataId,
            Secret,
            DateTimeOffset.FromUnixTimeSeconds(long.Parse(ts)),
            out var failureReason);

        valid.Should().BeTrue();
        failureReason.Should().BeNull();
    }

    [Fact]
    public void IsValid_ShouldRejectSignatureFromAnotherSecret()
    {
        var ts = "1765000000";
        var signature = Sign("123", "req", ts, "another-secret");

        var valid = MercadoPagoWebhookSignature.IsValid(
            $"ts={ts},v1={signature}",
            "req",
            "123",
            Secret,
            DateTimeOffset.FromUnixTimeSeconds(long.Parse(ts)),
            out var failureReason);

        valid.Should().BeFalse();
        failureReason.Should().Be("invalid_signature");
    }

    [Fact]
    public void IsValid_ShouldRejectManifestWithDifferentDataId()
    {
        var ts = "1765000000";
        var signature = Sign("123", "req", ts, Secret);

        var valid = MercadoPagoWebhookSignature.IsValid(
            $"ts={ts},v1={signature}",
            "req",
            "999",
            Secret,
            DateTimeOffset.FromUnixTimeSeconds(long.Parse(ts)),
            out var failureReason);

        valid.Should().BeFalse();
        failureReason.Should().Be("invalid_signature");
    }

    [Fact]
    public void IsValid_ShouldRejectTimestampOutsideTheWindow()
    {
        var ts = "1765000000";
        var signature = Sign("123", "req", ts, Secret);

        var valid = MercadoPagoWebhookSignature.IsValid(
            $"ts={ts},v1={signature}",
            "req",
            "123",
            Secret,
            DateTimeOffset.FromUnixTimeSeconds(long.Parse(ts)).AddMinutes(6),
            out var failureReason);

        valid.Should().BeFalse();
        failureReason.Should().Be("timestamp_out_of_window");
    }

    [Fact]
    public void IsValid_ShouldRejectMissingAndMalformedHeaders()
    {
        var now = DateTimeOffset.UtcNow;

        MercadoPagoWebhookSignature.IsValid(null, "req", "123", Secret, now, out var missing).Should().BeFalse();
        missing.Should().Be("missing_signature");

        MercadoPagoWebhookSignature.IsValid("ts=1", "req", "123", Secret, now, out var malformed).Should().BeFalse();
        malformed.Should().Be("malformed_signature");

        MercadoPagoWebhookSignature.IsValid("ts=abc,v1=00", "req", "123", Secret, now, out var badTs).Should().BeFalse();
        badTs.Should().Be("malformed_signature");
    }

    [Fact]
    public void IsValid_ShouldReportNotConfigured_WhenSecretIsBlank()
    {
        MercadoPagoWebhookSignature.IsConfigured(" ").Should().BeFalse();

        MercadoPagoWebhookSignature.IsValid("ts=1,v1=00", "req", "123", string.Empty, DateTimeOffset.UtcNow, out var reason)
            .Should().BeFalse();
        reason.Should().Be("not_configured");
    }

    [Fact]
    public void IsValid_ShouldAcceptTimestampInMilliseconds()
    {
        // O Mercado Pago já entregou `ts` em milissegundos; a magnitude não altera o manifesto.
        var ts = "1765000000123";
        var signature = Sign("123", "req", ts, Secret);

        var valid = MercadoPagoWebhookSignature.IsValid(
            $"ts={ts},v1={signature}",
            "req",
            "123",
            Secret,
            DateTimeOffset.FromUnixTimeMilliseconds(long.Parse(ts)).AddMinutes(1),
            out var failureReason);

        valid.Should().BeTrue();
        failureReason.Should().BeNull();
    }

    [Fact]
    public void IsValid_ShouldApplyTheWindowToMillisecondTimestamps()
    {
        var ts = "1765000000123";
        var signature = Sign("123", "req", ts, Secret);

        var valid = MercadoPagoWebhookSignature.IsValid(
            $"ts={ts},v1={signature}",
            "req",
            "123",
            Secret,
            DateTimeOffset.FromUnixTimeMilliseconds(long.Parse(ts)).AddMinutes(6),
            out var failureReason);

        valid.Should().BeFalse();
        failureReason.Should().Be("timestamp_out_of_window");
    }

    private static string Sign(string dataId, string requestId, string ts, string secret)
    {
        var manifest = MercadoPagoWebhookSignature.BuildManifest(dataId, requestId, ts);
        return Convert.ToHexString(
            HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(manifest))).ToLowerInvariant();
    }
}
