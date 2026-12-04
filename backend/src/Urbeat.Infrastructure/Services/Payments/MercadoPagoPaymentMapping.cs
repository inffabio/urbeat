using Urbeat.Application.Subscriptions;

namespace Urbeat.Infrastructure.Services.Payments;

/// <summary>
/// Normaliza o pagamento lido do Mercado Pago para <see cref="SubscriptionGatewayPayment"/> e
/// decide por qual endpoint ele precisa ser lido. Vive fora do webhook porque a verificação
/// manual ("Já paguei, verificar agora") consulta o gateway pelo mesmo caminho e não pode
/// divergir da entrega assíncrona.
/// </summary>
internal static class MercadoPagoPaymentMapping
{
    /// <summary>
    /// A API legada de payments identifica pagamentos por id numérico; a Orders API usa ids
    /// alfanuméricos (prefixo <c>ORD</c> no sandbox). O formato decide o endpoint de leitura.
    /// </summary>
    public static bool LooksLikeLegacyPaymentId(string transactionId)
        => transactionId.Length > 0 && transactionId.All(char.IsAsciiDigit);

    public static SubscriptionGatewayPayment ToSubscriptionGatewayPayment(MercadoPagoPaymentDetails details)
    {
        return new SubscriptionGatewayPayment(
            details.TransactionId,
            details.Status,
            details.StatusDetail,
            details.Amount,
            details.CurrencyId,
            details.PaymentMethodId,
            details.PaymentTypeId,
            details.ExternalReference,
            details.QrCode,
            details.QrCodeBase64,
            details.TicketUrl,
            details.ExpiresAtUtc,
            details.DateApprovedUtc,
            details.IsSimulated,
            details.RawPayload);
    }

    public static SubscriptionGatewayPayment ToSubscriptionGatewayPayment(
        MercadoPagoOrderDetails details,
        bool isSandbox = false)
    {
        return new SubscriptionGatewayPayment(
            details.OrderId,
            details.Status,
            details.StatusDetail,
            details.Amount,
            details.CurrencyId,
            details.PaymentMethodId,
            details.PaymentTypeId,
            details.ExternalReference,
            details.QrCode,
            details.QrCodeBase64,
            details.TicketUrl,
            details.ExpiresAtUtc,
            details.DateApprovedUtc,
            details.IsSimulated,
            details.RawPayload)
        {
            IsSandbox = isSandbox
        };
    }
}
