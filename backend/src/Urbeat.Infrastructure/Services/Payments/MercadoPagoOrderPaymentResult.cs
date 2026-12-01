namespace Urbeat.Infrastructure.Services.Payments;

/// <summary>
/// Resposta de <c>POST /v1/orders</c> já normalizada pelo adapter. O <see cref="OrderId"/> é a
/// identidade do pagamento no Mercado Pago para a Orders API: é ele que o webhook entrega e que a
/// cobrança persiste como <c>GatewayPaymentId</c>.
/// </summary>
public sealed class MercadoPagoOrderPaymentResult
{
    public required string OrderId { get; init; }

    /// <summary>
    /// Status normalizado para o vocabulário da assinatura (<c>approved</c>, <c>pending</c>,
    /// <c>rejected</c>, <c>cancelled</c>, <c>refunded</c>, <c>charged_back</c>).
    /// </summary>
    public required string Status { get; init; }

    public string? StatusDetail { get; init; }

    public string? PaymentMethodId { get; init; }

    public string? PaymentTypeId { get; init; }

    public decimal? Amount { get; init; }

    public string? CurrencyId { get; init; }

    public string? QrCode { get; init; }

    public string? QrCodeBase64 { get; init; }

    public string? TicketUrl { get; init; }

    public DateTime? ExpiresAtUtc { get; init; }

    public bool IsSimulated { get; init; }

    public string RawPayload { get; init; } = string.Empty;
}
