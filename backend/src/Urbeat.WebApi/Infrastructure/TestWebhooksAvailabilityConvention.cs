using System.Net;
using Microsoft.AspNetCore.Mvc.ApplicationModels;
using Urbeat.WebApi.Controllers;

namespace Urbeat.WebApi.Infrastructure;

internal sealed class TestWebhooksAvailabilityConvention : IApplicationModelConvention
{
    public void Apply(ApplicationModel application)
    {
        var controller = application.Controllers.SingleOrDefault(x => x.ControllerType.AsType() == typeof(TestWebhooksController));
        if (controller is not null)
        {
            application.Controllers.Remove(controller);
        }
    }
}

public sealed record SubscriptionPixApprovalSettings(Guid StoreId)
{
    internal bool IsEnabled => StoreId != Guid.Empty;

    internal static SubscriptionPixApprovalSettings Read(IConfiguration configuration, IWebHostEnvironment environment)
    {
        var section = configuration.GetSection("Testing:SubscriptionPixApproval");
        return environment.IsDevelopment()
            && bool.TryParse(section["Enabled"], out var enabled) && enabled
            && Guid.TryParse(section["StoreId"], out var storeId) && storeId != Guid.Empty
            ? new(storeId)
            : new(Guid.Empty);
    }
}

internal static class TestWebhookLocalConnection
{
    internal static readonly object DirectLocalPeer = new();

    // Evaluate before UseForwardedHeaders can rewrite the peer or consume the forwarding headers.
    internal static bool IsDirectLoopback(HttpContext context)
    {
        var peer = context.Connection.RemoteIpAddress;
        if (peer?.IsIPv4MappedToIPv6 == true)
        {
            peer = peer.MapToIPv4();
        }

        var host = context.Request.Host.Host;
        return peer is not null && IPAddress.IsLoopback(peer)
            && (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase) || host is "127.0.0.1" or "[::1]")
            && !context.Request.Headers.Keys.Any(static key =>
                key.Equals("Forwarded", StringComparison.OrdinalIgnoreCase)
                || key.Equals("Via", StringComparison.OrdinalIgnoreCase)
                || key.StartsWith("X-Forwarded-", StringComparison.OrdinalIgnoreCase)
                || key.StartsWith("X-Original-", StringComparison.OrdinalIgnoreCase));
    }
}
