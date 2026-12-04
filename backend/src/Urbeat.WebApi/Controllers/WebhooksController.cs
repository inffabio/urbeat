using Urbeat.Application.Payments;
using Urbeat.Application.Subscriptions;
using Urbeat.Application.WhatsApp;
using Urbeat.Infrastructure.Services;
using Urbeat.Infrastructure.Services.Payments;
using Urbeat.Infrastructure.Services.WhatsApp;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using System.Text;

namespace Urbeat.WebApi.Controllers;

[ApiController]
[Route("api/webhooks")]
public sealed class WebhooksController : ControllerBase
{
    private readonly ISender _sender;
    private readonly AsaasWebhookOptions _asaasWebhookOptions;
    private readonly WhatsAppOptions _whatsAppOptions;
    private readonly MercadoPagoOptions _mercadoPagoOptions;
    private readonly IWebHostEnvironment _environment;
    private readonly ILogger<WebhooksController> _logger;

    public WebhooksController(
        ISender sender,
        IOptions<AsaasWebhookOptions> asaasWebhookOptions,
        IOptions<WhatsAppOptions> whatsAppOptions,
        IOptions<MercadoPagoOptions> mercadoPagoOptions,
        IWebHostEnvironment environment,
        ILogger<WebhooksController> logger)
    {
        _sender = sender;
        _asaasWebhookOptions = asaasWebhookOptions.Value;
        _whatsAppOptions = whatsAppOptions.Value;
        _mercadoPagoOptions = mercadoPagoOptions.Value;
        _environment = environment;
        _logger = logger;
    }

    [HttpPost("mercadopago")]
    [AllowAnonymous]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> MercadoPago(CancellationToken cancellationToken)
    {
        // O `data.id` da query é o que a assinatura cobre, então ele é a fonte do id processado.
        var dataId = Request.Query["data.id"].FirstOrDefault();

        if (!IsValidMercadoPagoSignature(dataId))
        {
            return Unauthorized();
        }

        using var reader = new StreamReader(Request.Body);
        var payload = await reader.ReadToEndAsync(cancellationToken);

        await _sender.Send(new ProcessMercadoPagoWebhookCommand(
            payload,
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            dataId), cancellationToken);

        return Ok(new { received = true });
    }

    [HttpPost("asaas")]
    [AllowAnonymous]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> Asaas(CancellationToken cancellationToken)
    {
        if (!IsValidAsaasToken())
        {
            return Unauthorized();
        }

        using var reader = new StreamReader(Request.Body);
        var payload = await reader.ReadToEndAsync(cancellationToken);

        await _sender.Send(new ProcessAsaasWebhookCommand(
            payload,
            HttpContext.Connection.RemoteIpAddress?.ToString()), cancellationToken);

        return Ok(new { received = true });
    }

    [HttpGet("whatsapp")]
    [AllowAnonymous]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public IActionResult VerifyWhatsApp()
    {
        var mode = Request.Query["hub.mode"].FirstOrDefault();
        var providedToken = Request.Query["hub.verify_token"].FirstOrDefault();
        var challenge = Request.Query["hub.challenge"].FirstOrDefault();

        if (!string.Equals(mode, "subscribe", StringComparison.Ordinal)
            || string.IsNullOrWhiteSpace(challenge)
            || !WhatsAppWebhookSignature.TokensMatch(_whatsAppOptions.WebhookVerifyToken, providedToken))
        {
            _logger.LogWarning("WhatsApp webhook verification rejected.");
            return StatusCode(StatusCodes.Status403Forbidden);
        }

        return Content(challenge, "text/plain");
    }

    [HttpPost("whatsapp")]
    [AllowAnonymous]
    [RequestSizeLimit(1_048_576)]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> WhatsApp(CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(_whatsAppOptions.AppSecret))
        {
            _logger.LogWarning("WhatsApp webhook rejected because the integration is not configured.");
            return Unauthorized();
        }

        using var bodyBuffer = new MemoryStream();
        await Request.Body.CopyToAsync(bodyBuffer, cancellationToken);
        var payloadBytes = bodyBuffer.ToArray();

        var signatureHeader = Request.Headers["X-Hub-Signature-256"].FirstOrDefault();
        if (!WhatsAppWebhookSignature.IsValidSignature(_whatsAppOptions.AppSecret, payloadBytes, signatureHeader))
        {
            _logger.LogWarning("WhatsApp webhook rejected because the signature is missing or invalid.");
            return Unauthorized();
        }

        var payload = Encoding.UTF8.GetString(payloadBytes);
        var result = await _sender.Send(
            new ProcessWhatsAppWebhookCommand(
                payload,
                HttpContext.Connection.RemoteIpAddress?.ToString()),
            cancellationToken);

        if (result.InvalidPayload)
        {
            return BadRequest(new { error = "Invalid WhatsApp webhook payload." });
        }

        return Ok(new { received = true });
    }

    private bool IsValidMercadoPagoSignature(string? dataId)
    {
        // O ambiente de teste do Mercado Pago assina as entregas com o segredo da própria
        // aplicação de teste; o mesmo id de webhook não chega nos dois ambientes. Os segredos
        // são tentados em sequência — produção primeiro — porque a assinatura não diz de qual
        // ambiente veio. A comparação continua em tempo constante e nenhum segredo é logado.
        var secrets = new List<string>(2);
        if (MercadoPagoWebhookSignature.IsConfigured(_mercadoPagoOptions.WebhooksSecret))
        {
            secrets.Add(_mercadoPagoOptions.WebhooksSecret);
        }

        if (MercadoPagoWebhookSignature.IsConfigured(_mercadoPagoOptions.SandboxWebhooksSecret))
        {
            secrets.Add(_mercadoPagoOptions.SandboxWebhooksSecret);
        }

        if (secrets.Count == 0)
        {
            // Fora de Development a rota falha fechada: sem o segredo de webhooks qualquer
            // requisição poderia forjar um pagamento aprovado. A tolerância sem segredo
            // existe só para o desenvolvimento local e para a suíte de testes.
            if (!_environment.IsDevelopment())
            {
                _logger.LogError(
                    "Mercado Pago webhook rejected because neither MercadoPago:WebhooksSecret nor MercadoPago:SandboxWebhooksSecret is configured outside Development.");
                return false;
            }

            _logger.LogWarning(
                "Mercado Pago webhook accepted without signature validation because no Mercado Pago webhook secret is configured in Development.");
            return true;
        }

        var signature = Request.Headers["x-signature"].FirstOrDefault();
        var requestId = Request.Headers["x-request-id"].FirstOrDefault();
        var nowUtc = DateTimeOffset.UtcNow;
        string? failureReason = null;

        foreach (var secret in secrets)
        {
            if (MercadoPagoWebhookSignature.IsValid(
                    signature,
                    requestId,
                    dataId,
                    secret,
                    nowUtc,
                    out failureReason))
            {
                return true;
            }
        }

        _logger.LogWarning("Mercado Pago webhook rejected because the signature is missing or invalid ({Reason}).", failureReason);
        return false;
    }

    private bool IsValidAsaasToken()
    {
        if (string.IsNullOrWhiteSpace(_asaasWebhookOptions.Token))
        {
            return false;
        }

        var requestToken = Request.Headers["asaas-access-token"].FirstOrDefault();
        return string.Equals(requestToken, _asaasWebhookOptions.Token, StringComparison.Ordinal);
    }
}
