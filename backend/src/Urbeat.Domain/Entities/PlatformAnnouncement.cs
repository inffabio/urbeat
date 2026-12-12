namespace Urbeat.Domain.Entities;

/// <summary>
/// Comunicado criado pelo administrador da plataforma. A campanha é o registro do envio; cada
/// destinatário recebe um <see cref="SellerInboxItem"/> com o próprio estado de leitura.
/// </summary>
public sealed class PlatformAnnouncement : BaseEntity
{
    public string Title { get; set; } = string.Empty;

    public string Message { get; set; } = string.Empty;

    public NotificationChannel Channel { get; set; } = NotificationChannel.Both;

    public AnnouncementAudience Audience { get; set; } = AnnouncementAudience.AllSellers;

    /// <summary>Lojista alvo quando <see cref="Audience"/> é <see cref="AnnouncementAudience.SpecificSeller"/>.</summary>
    public Guid? TargetSellerUserId { get; set; }

    public Guid CreatedByUserId { get; set; }

    public int RecipientCount { get; set; }
}
