using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Sockets;
using System.Security.Claims;
using Urbeat.Application.Dtos;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Urbeat.WebApi.Controllers;

[ApiController]
[Route("api/printer-config")]
[Authorize(Policy = AuthorizationPolicies.SellerOnly)]
public sealed class PrinterConfigController : ControllerBase
{
    private readonly IPrinterConfigService _service;

    public PrinterConfigController(IPrinterConfigService service)
    {
        _service = service;
    }

    [HttpGet("presets")]
    public async Task<IActionResult> GetPresets(CancellationToken cancellationToken)
    {
        var presets = await _service.GetPresetsAsync(cancellationToken);
        return Ok(presets);
    }

    [HttpGet("store")]
    public async Task<IActionResult> GetStoreConfig(CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        if (userId is null) return Unauthorized();
        var config = await _service.GetStoreConfigAsync(userId.Value, cancellationToken);
        if (config is null) return NoContent();
        return Ok(config);
    }

    [HttpPut("store")]
    public async Task<IActionResult> SaveStoreConfig([FromBody] StorePrinterConfigRequestDto request, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        if (userId is null) return Unauthorized();

        // The printer lives on the store LAN; a public address here means the seller mistyped it and
        // every Wi-Fi print would fail (or, worse, reach an unrelated host).
        if (!string.IsNullOrWhiteSpace(request.WifiIpAddress) && !IsPrivateIpv4(request.WifiIpAddress))
            return BadRequest("Informe um IP de rede local valido para o Wi-Fi.");

        var result = await _service.SaveStoreConfigAsync(userId.Value, request, cancellationToken);
        return Ok(result);
    }

    [HttpPost("wifi-print")]
    public async Task<IActionResult> WifiPrint([FromBody] WifiPrintRequest request, CancellationToken cancellationToken)
    {
        // Every failure answers the same `{ ok: false, message }` shape, so the frontend can show it
        // without special-casing which kind of rejection it got.
        if (string.IsNullOrWhiteSpace(request.IpAddress) || string.IsNullOrWhiteSpace(request.Base64Data))
            return BadRequest(new { ok = false, message = "IP e dados sao obrigatorios." });

        if (!IsPrivateIpv4(request.IpAddress))
            return BadRequest(new { ok = false, message = "Apenas IPs de rede local sao permitidos." });

        if (request.Port < 0 || request.Port > 65535)
            return BadRequest(new { ok = false, message = "Porta invalida." });

        var port = request.Port > 0 ? request.Port : 9100;

        try
        {
            // Malformed base64 is a client error, not a server fault: parse it where the catch lives.
            var data = Convert.FromBase64String(request.Base64Data);

            using var client = new TcpClient();
            await client.ConnectAsync(IPAddress.Parse(request.IpAddress), port, cancellationToken);
            await using var stream = client.GetStream();
            await stream.WriteAsync(data, cancellationToken);
            await stream.FlushAsync(cancellationToken);
            return Ok(new { ok = true, message = "Enviado para a impressora Wi-Fi." });
        }
        catch (FormatException)
        {
            return BadRequest(new { ok = false, message = "Dados da impressao em base64 invalidos." });
        }
        catch (Exception ex)
        {
            return BadRequest(new { ok = false, message = $"Falha ao conectar na impressora: {ex.Message}" });
        }
    }

    /// <summary>
    /// The printer is reachable only on the store LAN, so only RFC 1918 IPv4 literals are accepted.
    /// A prefix-only match would let "192.168.0." or "192.168.0.1;evil" through to <c>TcpClient</c>.
    /// </summary>
    private static bool IsPrivateIpv4(string value)
    {
        if (!IPAddress.TryParse(value, out var address)) return false;
        if (address.AddressFamily != AddressFamily.InterNetwork) return false;

        var bytes = address.GetAddressBytes();
        return bytes[0] == 10
            || (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31)
            || (bytes[0] == 192 && bytes[1] == 168);
    }

    private Guid? GetCurrentUserId()
    {
        var subject = User.FindFirst(JwtRegisteredClaimNames.Sub)?.Value
            ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        return Guid.TryParse(subject, out var userId) ? userId : null;
    }
}

public sealed class WifiPrintRequest
{
    public string IpAddress { get; set; } = string.Empty;
    public int Port { get; set; } = 9100;
    public string Base64Data { get; set; } = string.Empty;
}
