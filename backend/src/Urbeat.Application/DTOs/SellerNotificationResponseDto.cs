using Urbeat.Domain.Entities;

namespace Urbeat.Application.DTOs;

/// <summary>Item unificado da central de notificações do lojista.</summary>
public sealed class SellerNotificationResponseDto
{
    public Guid Id { get; init; }

    /// <summary>Pedido de origem; nulo para avisos de cobrança e comunicados.</summary>
    public Guid? OrderId { get; init; }

    /// <summary>Tabela de origem do item, usada pelo cliente para escolher ícone e destino.</summary>
    public SellerNotificationSource Source { get; init; }

    /// <summary>Tipo transacional; nulo para itens da caixa de entrada.</summary>
    public NotificationType? Type { get; init; }

    public string Title { get; init; } = string.Empty;

    public string Message { get; init; } = string.Empty;

    /// <summary>Destino opcional ao abrir o item (por exemplo, a tela da mensalidade).</summary>
    public string? LinkUrl { get; init; }

    public bool IsRead { get; init; }

    public DateTime CreatedAtUtc { get; init; }
}
