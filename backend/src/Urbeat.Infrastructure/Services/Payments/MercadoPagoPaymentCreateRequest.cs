namespace Urbeat.Infrastructure.Services.Payments;

/// <summary>
/// Pedido de criação de pagamento avulso (<c>POST /v1/payments</c>). O valor é sempre
/// calculado no servidor a partir da cobrança; o navegador só envia o token do cartão,
/// o meio de pagamento e os dados do pagador.
/// </summary>
public sealed class MercadoPagoPaymentCreateRequest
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

    public string? IssuerId { get; init; }

    /// <summary>
    /// Expiração do PIX enviada ao gateway (<c>date_of_expiration</c>). O Mercado Pago assume 24h
    /// quando ausente, mas a âncora explícita é o que garante que uma cobrança <c>Pending</c> tenha
    /// expiração registrada — sem ela o pagamento nunca vence e a tela não libera nova tentativa.
    /// </summary>
    public DateTime? DateOfExpirationUtc { get; init; }

    public required string IdempotencyKey { get; init; }

    public string? NotificationUrl { get; init; }

    public bool IsPix => string.Equals(PaymentMethodId, "pix", StringComparison.OrdinalIgnoreCase);
}
