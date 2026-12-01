namespace Urbeat.Infrastructure.Services.Payments;

/// <summary>
/// Resposta de <c>POST /v1/payments</c> já normalizada pelo adapter.
/// </summary>
public sealed class MercadoPagoPaymentResult
{
    public required string PaymentId { get; init; }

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
