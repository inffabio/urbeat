using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Security;

namespace Urbeat.WebApi.Controllers;

/// <summary>
/// Dashboard half of the Android print agent: the seller issues a pairing code, watches whether the
/// phone is polling and unpairs it. Everything is scoped to the seller's own store, resolved from
/// the session user — the seller never sends a store id.
/// </summary>
[ApiController]
[Route("api/seller/printing/agent")]
[Authorize(Policy = AuthorizationPolicies.SellerOnly)]
public sealed class SellerPrintAgentController : ControllerBase
{
    private readonly IPrintAgentService _printAgentService;

    public SellerPrintAgentController(IPrintAgentService printAgentService)
    {
        _printAgentService = printAgentService;
    }

    /// <summary>Issues a fresh, single-use code; the previous unused code stops working immediately.</summary>
    [HttpPost("pairing-code")]
    [ProducesResponseType<PrintAgentPairingCodeResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> CreatePairingCode(CancellationToken cancellationToken)
    {
        var sellerUserId = GetCurrentUserId();
        if (sellerUserId is null) return Unauthorized();

        var result = await _printAgentService.CreatePairingCodeAsync(sellerUserId.Value, cancellationToken);
        return result is null ? NotFound() : Ok(result);
    }

    [HttpGet("status")]
    [ProducesResponseType<PrintAgentStatusResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetStatus(CancellationToken cancellationToken)
    {
        var sellerUserId = GetCurrentUserId();
        if (sellerUserId is null) return Unauthorized();

        var result = await _printAgentService.GetStatusAsync(sellerUserId.Value, cancellationToken);
        return result is null ? NotFound() : Ok(result);
    }

    /// <summary>Revokes the paired device and returns the jobs it was holding to the queue.</summary>
    [HttpDelete]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Unpair(CancellationToken cancellationToken)
    {
        var sellerUserId = GetCurrentUserId();
        if (sellerUserId is null) return Unauthorized();

        var result = await _printAgentService.UnpairAsync(sellerUserId.Value, cancellationToken);
        return result ? NoContent() : NotFound();
    }

    /// <summary>
    /// Tickets the phone reported as failed or ambiguous. The device never retries them on its own, so
    /// the dashboard shows them with a reprint action.
    /// </summary>
    [HttpGet("jobs")]
    [ProducesResponseType<PrintAgentAttentionResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetAttentionJobs(CancellationToken cancellationToken)
    {
        var sellerUserId = GetCurrentUserId();
        if (sellerUserId is null) return Unauthorized();

        var result = await _printAgentService.ListAttentionJobsAsync(sellerUserId.Value, cancellationToken);
        return result is null ? NotFound() : Ok(result);
    }

    /// <summary>
    /// Queues a fresh copy of a failed/ambiguous ticket for the paired device. A copy the device
    /// already printed blocks a new one, so the seller cannot put a duplicate on the counter.
    /// </summary>
    [HttpPost("jobs/{cursor:long}/reprint")]
    [ProducesResponseType<PrintAgentReprintResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> Reprint(long cursor, CancellationToken cancellationToken)
    {
        var sellerUserId = GetCurrentUserId();
        if (sellerUserId is null) return Unauthorized();

        var result = await _printAgentService.ReprintAsync(sellerUserId.Value, cursor, cancellationToken);

        return result.Outcome switch
        {
            PrintAgentReprintOutcome.Queued => Ok(new PrintAgentReprintResponseDto { Cursor = result.Cursor }),
            PrintAgentReprintOutcome.PrinterNotConfigured =>
                Conflict(new { error = "A loja não tem impressora configurada." }),
            PrintAgentReprintOutcome.AlreadyPrinted =>
                Conflict(new { error = "Este cupom já foi impresso pela reimpressão anterior." }),
            _ => NotFound()
        };
    }

    private Guid? GetCurrentUserId()
    {
        var subject = User.FindFirst(JwtRegisteredClaimNames.Sub)?.Value
            ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        return Guid.TryParse(subject, out var userId) ? userId : null;
    }
}
