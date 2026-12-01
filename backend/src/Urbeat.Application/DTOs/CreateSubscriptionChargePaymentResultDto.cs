namespace Urbeat.Application.DTOs;

/// <summary>
/// Resultado interno da cobrança da assinatura, usado pelo controller para
/// escolher o código HTTP. Espelha o padrão de
/// <see cref="ContractSellerSubscriptionResultDto"/>. Uma cobrança de outra
/// loja responde como inexistente para não revelar ids de terceiros.
/// </summary>
public sealed class CreateSubscriptionChargePaymentResultDto
{
    public bool NotFound { get; init; }

    /// <summary>Cobrança já paga, cancelada ou com pagamento pendente em andamento.</summary>
    public bool Conflict { get; init; }

    public string? ConflictReason { get; init; }

    /// <summary>Erro de validação do pedido (campos ausentes/inválidos).</summary>
    public string? ValidationError { get; init; }

    /// <summary>O gateway recusou o pagamento; nada foi confirmado.</summary>
    public string? GatewayError { get; init; }

    /// <summary>Verdadeiro quando a falha foi de transporte/configuração (502), não recusa (400).</summary>
    public bool GatewayUnavailable { get; init; }

    public CreateSubscriptionChargePaymentResponseDto? Response { get; init; }
}
