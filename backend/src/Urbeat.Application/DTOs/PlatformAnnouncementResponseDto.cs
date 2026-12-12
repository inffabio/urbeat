using Urbeat.Domain.Entities;

namespace Urbeat.Application.DTOs;

/// <summary>Campanha de comunicado já enviada, exibida no histórico do painel administrativo.</summary>
public sealed class PlatformAnnouncementResponseDto
{
    public Guid Id { get; init; }

    public string Title { get; init; } = string.Empty;

    public string Message { get; init; } = string.Empty;

    public NotificationChannel Channel { get; init; }

    public AnnouncementAudience Audience { get; init; }

    public Guid? TargetSellerUserId { get; init; }

    public Guid CreatedByUserId { get; init; }

    /// <summary>Quantos lojistas a campanha alcançou no momento do envio.</summary>
    public int RecipientCount { get; init; }

    public DateTime CreatedAtUtc { get; init; }
}
