namespace Urbeat.Application.DTOs;

/// <summary>
/// Resultado da cobrança da assinatura. Sempre devolve o estado mais recente da
/// cobrança para a tela atualizar QR Code, status ou mensagem de erro.
/// </summary>
public sealed class CreateSubscriptionChargePaymentResponseDto
{
    public required CurrentSubscriptionChargeDto Charge { get; init; }

    public required string PaymentId { get; init; }

    /// <summary>Status bruto devolvido pelo gateway (<c>approved</c>, <c>pending</c>, ...).</summary>
    public string Status { get; init; } = string.Empty;

    public string? StatusDetail { get; init; }

    /// <summary>Verdadeiro quando o pagamento veio do modo simulado do adapter.</summary>
    public bool IsSimulated { get; init; }

    /// <summary>
    /// Verdadeiro quando o pagamento foi criado no ambiente de teste (sandbox) do Mercado Pago.
    /// Nenhuma cobrança real foi feita.
    /// </summary>
    public bool IsSandbox { get; init; }
}
