using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using FluentValidation;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Urbeat.Application.DTOs;
using Urbeat.Application.Security;
using Urbeat.Application.Subscriptions;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.WebApi.Controllers;

/// <summary>
/// Parâmetros globais da régua de cobrança da assinatura (dias de aviso,
/// tolerância e canal padrão), lidos e gravados pelo cartão
/// "Parâmetros de Cobrança e Tolerância" da tela de Planos.
/// </summary>
[ApiController]
[Route("api/admin/billing")]
[Authorize(Policy = AuthorizationPolicies.AdminOnly)]
public sealed class AdminBillingSettingsController : ControllerBase
{
    private readonly ISubscriptionBillingSettingsService _settings;
    private readonly IValidator<SubscriptionBillingSettingsDto> _validator;
    private readonly ApplicationDbContext _dbContext;
    private readonly ILogger<AdminBillingSettingsController> _logger;

    public AdminBillingSettingsController(
        ISubscriptionBillingSettingsService settings,
        IValidator<SubscriptionBillingSettingsDto> validator,
        ApplicationDbContext dbContext,
        ILogger<AdminBillingSettingsController> logger)
    {
        _settings = settings;
        _validator = validator;
        _dbContext = dbContext;
        _logger = logger;
    }

    [HttpGet("settings")]
    [ProducesResponseType<SubscriptionBillingSettingsDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> Get(CancellationToken cancellationToken)
    {
        var settings = await _settings.GetAsync(cancellationToken);
        return Ok(settings);
    }

    [HttpPut("settings")]
    [ProducesResponseType<SubscriptionBillingSettingsDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> Update(
        [FromBody] SubscriptionBillingSettingsDto request,
        CancellationToken cancellationToken)
    {
        if (!TryGetActorId(out _))
        {
            return Forbid();
        }

        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return ValidationProblemFrom(validation);
        }

        var updated = await _settings.UpdateAsync(request, cancellationToken);
        await WriteAuditAsync(updated, cancellationToken);

        return Ok(updated);
    }

    private IActionResult ValidationProblemFrom(FluentValidation.Results.ValidationResult validation)
    {
        var errors = validation.Errors
            .GroupBy(x => x.PropertyName)
            .ToDictionary(
                keySelector: group => group.Key,
                elementSelector: group => group.Select(x => x.ErrorMessage).ToArray());

        return base.ValidationProblem(new ValidationProblemDetails(errors));
    }

    private bool TryGetActorId(out Guid actorId)
    {
        var claim = User.FindFirstValue(ClaimTypes.NameIdentifier);
        return Guid.TryParse(claim, out actorId) && actorId != Guid.Empty;
    }

    private async Task WriteAuditAsync(
        SubscriptionBillingSettingsDto settings,
        CancellationToken cancellationToken)
    {
        var subject = User.FindFirst(JwtRegisteredClaimNames.Sub)?.Value
            ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        _dbContext.AuditLogs.Add(new AuditLog
        {
            UserId = Guid.TryParse(subject, out var userId) ? userId : null,
            Event = "SubscriptionBillingSettingsUpdated",
            Entity = "SubscriptionBillingSettings",
            Description =
                $"Billing settings updated: warning days [{string.Join(", ", settings.WarningDays)}], " +
                $"grace {settings.GraceDays} days, channel {settings.DefaultChannel}.",
            IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString()
        });

        try
        {
            await _dbContext.SaveChangesAsync(cancellationToken);
        }
        catch (Exception ex)
        {
            // The settings are already persisted; audit is best-effort.
            _logger.LogError(ex, "Failed to write audit log for the subscription billing settings.");
        }
    }
}
