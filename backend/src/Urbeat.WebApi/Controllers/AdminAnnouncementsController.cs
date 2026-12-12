using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using FluentValidation;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Security;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.WebApi.Controllers;

/// <summary>
/// Comunicados do suporte para os lojistas ("Enviar Comunicado / Suporte"). O envio é uma
/// campanha: o painel recebe o histórico e o lojista recebe no sininho e/ou por e-mail conforme
/// o canal escolhido.
/// </summary>
[ApiController]
[Route("api/admin/announcements")]
[Authorize(Policy = AuthorizationPolicies.AdminOnly)]
public sealed class AdminAnnouncementsController : ControllerBase
{
    private readonly IPlatformAnnouncementService _announcements;
    private readonly IValidator<CreatePlatformAnnouncementRequest> _validator;
    private readonly ApplicationDbContext _dbContext;
    private readonly ILogger<AdminAnnouncementsController> _logger;

    public AdminAnnouncementsController(
        IPlatformAnnouncementService announcements,
        IValidator<CreatePlatformAnnouncementRequest> validator,
        ApplicationDbContext dbContext,
        ILogger<AdminAnnouncementsController> logger)
    {
        _announcements = announcements;
        _validator = validator;
        _dbContext = dbContext;
        _logger = logger;
    }

    [HttpGet]
    [ProducesResponseType<IReadOnlyList<PlatformAnnouncementResponseDto>>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> List(CancellationToken cancellationToken)
    {
        var announcements = await _announcements.ListAsync(cancellationToken);
        return Ok(announcements);
    }

    [HttpPost]
    [ProducesResponseType<PlatformAnnouncementResponseDto>(StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Create(
        [FromBody] CreatePlatformAnnouncementRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetActorId(out var actorId))
        {
            return Forbid();
        }

        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return ValidationProblemFrom(validation);
        }

        var created = await _announcements.CreateAsync(actorId, request, cancellationToken);
        if (created is null)
        {
            return NotFound(new
            {
                error = "Lojista não encontrado.",
                code = "seller_not_found"
            });
        }

        await WriteAuditAsync(created, cancellationToken);

        return CreatedAtAction(nameof(List), created);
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
        PlatformAnnouncementResponseDto announcement,
        CancellationToken cancellationToken)
    {
        var subject = User.FindFirst(JwtRegisteredClaimNames.Sub)?.Value
            ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        _dbContext.AuditLogs.Add(new AuditLog
        {
            UserId = Guid.TryParse(subject, out var userId) ? userId : null,
            Event = "PlatformAnnouncementCreated",
            Entity = "PlatformAnnouncement",
            Description =
                $"Announcement {announcement.Id} sent to {announcement.Audience} " +
                $"({announcement.RecipientCount} recipients) via {announcement.Channel}.",
            IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString()
        });

        try
        {
            await _dbContext.SaveChangesAsync(cancellationToken);
        }
        catch (Exception ex)
        {
            // A campanha já foi entregue; auditoria é best-effort.
            _logger.LogError(ex, "Failed to write audit log for the platform announcement.");
        }
    }
}
