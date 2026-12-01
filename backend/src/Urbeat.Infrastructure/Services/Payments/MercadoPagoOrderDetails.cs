namespace Urbeat.Infrastructure.Services.Payments;

/// <summary>
/// Estado de uma order lido em <c>GET /v1/orders/{id}</c> e normalizado pelo adapter. Diferente de
/// <see cref="MercadoPagoPaymentDetails"/> (API legada de payments), aqui o status já chega no
/// vocabulário da assinatura e os dados do PIX ficam em <c>transactions.payments[].payment_method</c>.
/// </summary>
public sealed class MercadoPagoOrderDetails
{
    public required string OrderId { get; init; }

    /// <summary>
    /// Status normalizado para o vocabulário da assinatura (<c>approved</c>, <c>pending</c>,
    /// <c>rejected</c>, <c>cancelled</c>, <c>refunded</c>, <c>charged_back</c>).
    /// </summary>
    public required string Status { get; init; }

    public string? StatusDetail { get; init; }

    /// <summary>
    /// Valor autoritativo reportado pelo gateway. Um gateway real sempre o informa; quando vem
    /// nulo a cobrança não pode ser marcada como paga. Só o caminho simulado local pode omiti-lo.
    /// </summary>
    public decimal? Amount { get; init; }

    /// <summary>Moeda ISO reportada pelo gateway (normalmente <c>BRL</c>).</summary>
    public string? CurrencyId { get; init; }

    public string? ExternalReference { get; init; }

    public string? PaymentMethodId { get; init; }

    public string? PaymentTypeId { get; init; }

    public string? QrCode { get; init; }

    public string? QrCodeBase64 { get; init; }

    public string? TicketUrl { get; init; }

    public DateTime? DateApprovedUtc { get; init; }

    public DateTime? ExpiresAtUtc { get; init; }

    /// <summary>
    /// True apenas para o caminho simulado local, definido em código pelo adapter e nunca lido do
    /// payload externo.
    /// </summary>
    public bool IsSimulated { get; init; }

    public string RawPayload { get; init; } = string.Empty;
}
