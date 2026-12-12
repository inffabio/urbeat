namespace Urbeat.Domain.Entities;

/// <summary>Canal pelo qual um aviso de cobrança ou comunicado chega ao lojista.</summary>
public enum NotificationChannel
{
    /// <summary>Só o sininho do dashboard.</summary>
    InApp = 1,
    Email = 2,
    Both = 3
}
