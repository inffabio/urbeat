namespace Urbeat.Domain.Entities;

/// <summary>Público-alvo de um comunicado do administrador.</summary>
public enum AnnouncementAudience
{
    /// <summary>Todos os lojistas com loja e assinatura.</summary>
    AllSellers = 1,

    /// <summary>Um lojista específico, identificado por <see cref="PlatformAnnouncement.TargetSellerUserId"/>.</summary>
    SpecificSeller = 2
}
