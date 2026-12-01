namespace Urbeat.Application.DTOs;

/// <summary>
/// Resultado da verificação manual ("Já paguei, verificar agora"). O estado da cobrança é sempre o
/// persistido; <see cref="GatewayChecked"/> e <see cref="Notice"/> distinguem "o Mercado Pago
/// respondeu e nada mudou" de "não foi possível consultar o pagamento", para a tela não afirmar
/// que o pagamento não existe quando na verdade só não pôde ser lido.
/// </summary>
public sealed class VerifySubscriptionChargeResponseDto
{
    public required CurrentSubscriptionChargeDto Charge { get; init; }

    /// <summary>Verdadeiro quando o Mercado Pago foi consultado e respondeu o estado do pagamento.</summary>
    public bool GatewayChecked { get; init; }

    /// <summary>Verdadeiro quando a cobrança está paga (inclusive se já estava antes da verificação).</summary>
    public bool PaymentConfirmed { get; init; }

    /// <summary>
    /// Verdadeiro quando o pagamento existe mas não pode ser lido com as credenciais atuais
    /// (id legado da API de payments) ou ainda não é reconhecido pelo gateway (404 da Orders API).
    /// </summary>
    public bool Unverifiable { get; init; }

    /// <summary>Mensagem para a tela anunciar como <c>role="status"</c>; nunca é erro de formulário.</summary>
    public string? Notice { get; init; }
}
