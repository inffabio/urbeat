namespace Urbeat.Application.DTOs;

/// <summary>
/// Resultado interno da verificação manual do pagamento da assinatura, usado pelo controller para
/// escolher o código HTTP. Espelha o padrão de
/// <see cref="CreateSubscriptionChargePaymentResultDto"/>. Uma cobrança de outra loja responde
/// como inexistente para não revelar ids de terceiros.
/// </summary>
public sealed class VerifySubscriptionChargeResultDto
{
    public bool NotFound { get; init; }

    /// <summary>O Mercado Pago não respondeu; nada mudou e o lojista pode tentar de novo (502).</summary>
    public bool GatewayUnavailable { get; init; }

    /// <summary>Mensagem da falha de gateway, quando ela não é de transporte/configuração.</summary>
    public string? GatewayError { get; init; }

    public VerifySubscriptionChargeResponseDto? Response { get; init; }
}
