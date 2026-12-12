namespace Urbeat.Domain.Entities;

/// <summary>Origem do item na caixa de entrada do lojista.</summary>
public enum SellerInboxItemKind
{
    /// <summary>Aviso automático da régua de cobrança.</summary>
    Billing = 1,

    /// <summary>Comunicado enviado pelo administrador da plataforma.</summary>
    Announcement = 2
}
