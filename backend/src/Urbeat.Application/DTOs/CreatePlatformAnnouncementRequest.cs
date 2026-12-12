using Urbeat.Domain.Entities;

namespace Urbeat.Application.DTOs;

/// <summary>
/// Comunicado manual do administrador ("Enviar Comunicado / Suporte"). O público pode ser
/// todos os lojistas ou um lojista específico; o canal decide se a entrega sai no sininho do
/// painel, por e-mail ou nas duas vias.
/// </summary>
public sealed class CreatePlatformAnnouncementRequest
{
    public string Title { get; set; } = string.Empty;

    public string Message { get; set; } = string.Empty;

    public NotificationChannel Channel { get; set; } = NotificationChannel.Both;

    public AnnouncementAudience Audience { get; set; } = AnnouncementAudience.AllSellers;

    /// <summary>Obrigatório quando <see cref="Audience"/> é <see cref="AnnouncementAudience.SpecificSeller"/>.</summary>
    public Guid? TargetSellerUserId { get; set; }
}
