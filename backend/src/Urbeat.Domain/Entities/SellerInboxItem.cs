namespace Urbeat.Domain.Entities;

/// <summary>
/// Item da caixa de entrada do lojista (sininho). Uma linha por aviso de cobrança ou por
/// entrega de comunicado; <see cref="OccurrenceKey"/> é a chave de idempotência que impede o
/// mesmo marco ou a mesma campanha de gerar duas linhas.
/// </summary>
public sealed class SellerInboxItem : BaseEntity
{
    public Guid RecipientUserId { get; set; }

    public Guid? StoreId { get; set; }

    public SellerInboxItemKind Kind { get; set; }

    public NotificationChannel Channel { get; set; } = NotificationChannel.InApp;

    public string Title { get; set; } = string.Empty;

    public string Message { get; set; } = string.Empty;

    /// <summary>Destino opcional ao abrir o item (por exemplo, a tela da mensalidade).</summary>
    public string? LinkUrl { get; set; }

    /// <summary>Campanha que originou o item; nulo para avisos automáticos de cobrança.</summary>
    public Guid? AnnouncementId { get; set; }

    /// <summary>Chave determinística do marco/campanha, única por destinatário.</summary>
    public string OccurrenceKey { get; set; } = string.Empty;

    public bool IsRead { get; set; }

    public DateTime? ReadAtUtc { get; set; }

    /// <summary>Marca do envio por e-mail; nula quando o canal não inclui e-mail ou o envio falhou.</summary>
    public DateTime? EmailSentAtUtc { get; set; }

    public void MarkAsRead(DateTime nowUtc)
    {
        IsRead = true;
        ReadAtUtc = nowUtc;
    }
}
