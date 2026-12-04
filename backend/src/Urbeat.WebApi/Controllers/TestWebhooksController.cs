using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Security;
using Urbeat.WebApi.Infrastructure;

namespace Urbeat.WebApi.Controllers;

[ApiController]
[Route("api/test/webhooks")]
[Authorize(Policy = AuthorizationPolicies.AdminOnly)]
[ApiExplorerSettings(IgnoreApi = true)]
public sealed class TestWebhooksController(
    SubscriptionPixApprovalSettings settings,
    ISubscriptionPixApprovalSimulator simulator) : ControllerBase
{
    [HttpPost("subscriptions/pix/{chargeId:guid}/approve")]
    public async Task<IActionResult> ApproveSubscriptionPix(Guid chargeId, CancellationToken cancellationToken)
    {
        if (!HttpContext.Items.TryGetValue(TestWebhookLocalConnection.DirectLocalPeer, out var peer))
        {
            return NotFound();
        }

        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var adminId) || adminId == Guid.Empty)
        {
            return Forbid();
        }

        var result = await simulator.ApproveAsync(chargeId, settings.StoreId, adminId, peer as string, cancellationToken);
        return result.Outcome switch
        {
            SubscriptionPixApprovalOutcome.NotFound => NotFound(),
            SubscriptionPixApprovalOutcome.Conflict => Problem(
                statusCode: StatusCodes.Status409Conflict,
                title: "A cobrança não é elegível para a simulação local de pagamento PIX."),
            SubscriptionPixApprovalOutcome.Applied or SubscriptionPixApprovalOutcome.AlreadyPaid => Ok(new
            {
                chargeId,
                simulated = true,
                alreadyPaid = result.Outcome == SubscriptionPixApprovalOutcome.AlreadyPaid,
                paidAtUtc = result.PaidAtUtc
            }),
            _ => throw new InvalidOperationException("Unexpected test PIX approval outcome.")
        };
    }
}
