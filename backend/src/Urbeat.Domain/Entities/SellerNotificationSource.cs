namespace Urbeat.Domain.Entities;

/// <summary>
/// Origem de um item da central de notificações do lojista. A lista do sininho une as duas
/// tabelas de origem; o cliente usa o valor para escolher ícone, destino e agrupamento.
/// </summary>
public enum SellerNotificationSource
{
    /// <summary>Notificação transacional de pedido (<c>Notifications</c>).</summary>
    Order = 1,

    /// <summary>Aviso automático da régua de cobrança (<c>SellerInboxItems</c>).</summary>
    Billing = 2,

    /// <summary>Comunicado enviado pelo administrador da plataforma (<c>SellerInboxItems</c>).</summary>
    Announcement = 3
}
