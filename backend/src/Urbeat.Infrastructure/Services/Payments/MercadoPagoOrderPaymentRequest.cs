namespace Urbeat.Infrastructure.Services.Payments;

/// <summary>
/// Pedido de criação de um pagamento avulso pela Orders API (<c>POST /v1/orders</c>). O valor é
/// sempre calculado no servidor a partir da cobrança; o navegador só envia o token do cartão, o
/// meio de pagamento, as parcelas e os dados do pagador.
/// </summary>
/// <remarks>
/// A Orders API não aceita <c>issuer_id</c> dentro de <c>payment_method</c> (diferente da API
/// legada de payments) e não recebe <c>notification_url</c> (a notificação é configurada no painel
/// do Mercado Pago). A expiração do PIX não vem do navegador: é configurada no adapter
/// (<c>Payment.MercadoPagoPixExpirationMinutes</c> no dashboard, com fallback em
/// <c>MercadoPago:PixExpirationMinutes</c>) e enviada em
/// <c>transactions.payments[].expiration_time</c>; o gateway ainda pode devolver
/// <c>date_of_expiration</c>, que prevalece sobre o fallback local.
/// </remarks>
public sealed class MercadoPagoOrderPaymentRequest
{
    public required decimal Amount { get; init; }

    public string Description { get; init; } = string.Empty;

    /// <summary>Referência externa (id da cobrança da assinatura).</summary>
    public required string ExternalReference { get; init; }

    public required string PayerEmail { get; init; }

    public string? PayerFirstName { get; init; }

    public string? PayerLastName { get; init; }

    /// <summary>CPF sem pontuação; obrigatório no PIX.</summary>
    public string? PayerCpf { get; init; }

    /// <summary><c>pix</c>, <c>visa</c>, <c>master</c>, ...</summary>
    public required string PaymentMethodId { get; init; }

    /// <summary><c>credit_card</c>, <c>bank_transfer</c>, ...</summary>
    public string? PaymentTypeId { get; init; }

    /// <summary>Token de cartão gerado pelo Payment Brick. Nulo para PIX.</summary>
    public string? Token { get; init; }

    public int? Installments { get; init; }

    public required string IdempotencyKey { get; init; }

    public bool IsPix => string.Equals(PaymentMethodId, "pix", StringComparison.OrdinalIgnoreCase);
}
