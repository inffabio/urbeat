using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Security;

namespace Urbeat.WebApi.Controllers;

/// <summary>
/// Device half of the Android print agent. The app pairs once with a code, then polls
/// <c>jobs/next</c>, prints the bytes and acknowledges with the claim token.
///
/// The store and device identity come from the device token's row, never from the request body, so
/// every endpoint below is implicitly scoped to the store this phone was paired with.
/// </summary>
[ApiController]
[Route("api/print-agent")]
[Authorize(Policy = AuthorizationPolicies.PrintAgentOnly)]
public sealed class PrintAgentController : ControllerBase
{
    private readonly IPrintAgentService _printAgentService;

    public PrintAgentController(IPrintAgentService printAgentService)
    {
        _printAgentService = printAgentService;
    }

    /// <summary>
    /// Exchanges the six-character code shown on the dashboard for a device token. The token is
    /// returned exactly once; the app stores it in its keystore.
    /// </summary>
    [HttpPost("pair")]
    [AllowAnonymous]
    [EnableRateLimiting("print-agent-pair")]
    [ProducesResponseType<PrintAgentPairResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> Pair(
        [FromBody] PrintAgentPairRequestDto request,
        CancellationToken cancellationToken)
    {
        var result = await _printAgentService.PairAsync(request, cancellationToken);

        // Unknown, expired and already-used codes are indistinguishable on purpose: the response
        // must not tell an attacker which of those it guessed.
        return result is null
            ? BadRequest(new { error = "Código inválido ou expirado. Gere um novo código no painel." })
            : Ok(result);
    }

    /// <summary>The next pending job for this device's store, under a lease; 204 when the queue is empty.</summary>
    [HttpPost("jobs/next")]
    [ProducesResponseType<PrintAgentClaimedJobDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> ClaimNext(CancellationToken cancellationToken)
    {
        if (!TryGetDeviceIdentity(out var deviceId, out var storeId)) return Forbid();

        var job = await _printAgentService.ClaimNextJobAsync(deviceId, storeId, cancellationToken);
        return job is null ? NoContent() : Ok(job);
    }

    /// <summary>
    /// Records what the printer did with the bytes. 409 means the lease was lost (expired or already
    /// acknowledged) and the app must not retry the same claim.
    /// </summary>
    [HttpPost("jobs/{cursor:long}/ack")]
    [ProducesResponseType<PrintAgentAckResult>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> Acknowledge(
        [FromRoute] long cursor,
        [FromBody] PrintAgentAckRequestDto request,
        CancellationToken cancellationToken)
    {
        if (!TryGetDeviceIdentity(out var deviceId, out var storeId)) return Forbid();

        var result = await _printAgentService.AcknowledgeAsync(
            deviceId, storeId, cursor, request, cancellationToken);

        return result.Outcome switch
        {
            PrintAgentAckOutcome.Accepted => Ok(result),
            PrintAgentAckOutcome.NotFound => NotFound(),
            _ => Conflict(result)
        };
    }

    /// <summary>Keeps the device visible as online on the dashboard; also reports the app version.</summary>
    [HttpPost("heartbeat")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Heartbeat(
        [FromBody] PrintAgentHeartbeatRequestDto request,
        CancellationToken cancellationToken)
    {
        if (!TryGetDeviceIdentity(out var deviceId, out var storeId)) return Forbid();

        var alive = await _printAgentService.HeartbeatAsync(deviceId, storeId, request, cancellationToken);
        return alive ? NoContent() : Unauthorized();
    }

    private bool TryGetDeviceIdentity(out Guid deviceId, out Guid storeId)
    {
        var deviceIdValue = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        var storeIdValue = User.FindFirst(PrintAgentAuthentication.StoreIdClaim)?.Value;

        if (!Guid.TryParse(deviceIdValue, out deviceId))
        {
            storeId = Guid.Empty;
            return false;
        }

        return Guid.TryParse(storeIdValue, out storeId);
    }
}
