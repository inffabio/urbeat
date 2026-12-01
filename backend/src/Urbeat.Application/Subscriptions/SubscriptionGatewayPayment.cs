namespace Urbeat.Application.Subscriptions;

/// <summary>
/// Estado de um pagamento devolvido pelo gateway, normalizado para a
/// reconciliação da assinatura. Construído pelo adapter para que o mesmo fluxo
/// atenda tanto a resposta síncrona da criação quanto o webhook.
/// </summary>
public sealed record SubscriptionGatewayPayment(
    string PaymentId,
    string Status,
    string? StatusDetail,
    decimal? Amount,
    string? CurrencyId,
    string? PaymentMethodId,
    string? PaymentTypeId,
    string? ExternalReference,
    string? QrCode,
    string? QrCodeBase64,
    string? TicketUrl,
    DateTime? ExpiresAtUtc,
    DateTime? PaidAtUtc,
    bool IsSimulated,
    string RawPayload)
{
    public bool IsPaid => string.Equals(Status, "approved", StringComparison.OrdinalIgnoreCase);

    public bool IsPending => Status.Trim().ToLowerInvariant() is "pending" or "in_process" or "authorized";

    public bool IsFailed => Status.Trim().ToLowerInvariant() is "rejected" or "cancelled";

    public bool IsReversal => Status.Trim().ToLowerInvariant() is "refunded" or "charged_back";
}
