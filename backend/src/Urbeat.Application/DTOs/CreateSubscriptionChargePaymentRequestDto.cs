namespace Urbeat.Application.DTOs;

/// <summary>
/// Pedido de pagamento de uma cobrança de assinatura. O valor nunca vem do
/// cliente: o servidor usa sempre o <c>Amount</c> persistido na cobrança.
/// </summary>
public sealed class CreateSubscriptionChargePaymentRequestDto
{
    public SubscriptionPaymentMethod PaymentMethod { get; init; }

    /// <summary>
    /// Token de cartão gerado pelo Payment Brick no navegador. Obrigatório para
    /// cartão de crédito e nunca contém o número do cartão.
    /// </summary>
    public string? CardToken { get; init; }

    /// <summary>Bandeira/meio de pagamento devolvido pelo Brick (por exemplo <c>visa</c>).</summary>
    public string? PaymentMethodId { get; init; }

    /// <summary>Tipo do meio de pagamento (normalmente <c>credit_card</c>).</summary>
    public string? PaymentTypeId { get; init; }

    public int? Installments { get; init; }

    public string? IssuerId { get; init; }

    /// <summary>
    /// CPF do pagador. Obrigatório no PIX, que o Mercado Pago exige em
    /// <c>payer.identification</c>; no cartão o Brick já envia o documento.
    /// </summary>
    public string? PayerCpf { get; init; }
}
