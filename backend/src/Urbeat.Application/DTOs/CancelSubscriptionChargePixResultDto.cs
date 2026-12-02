namespace Urbeat.Application.DTOs;

/// <summary>
/// Resultado interno do cancelamento do PIX da assinatura, usado pelo controller para escolher o
/// código HTTP. Espelha o padrão de <see cref="VerifySubscriptionChargeResultDto"/>. Uma cobrança
/// de outra loja responde como inexistente para não revelar ids de terceiros.
/// </summary>
public sealed class CancelSubscriptionChargePixResultDto
{
    public bool NotFound { get; init; }

    /// <summary>O Mercado Pago não respondeu; o PIX continua como estava e o lojista pode tentar de novo (502).</summary>
    public bool GatewayUnavailable { get; init; }

    /// <summary>Mensagem da falha de gateway, quando ela não é de transporte/configuração.</summary>
    public string? GatewayError { get; init; }

    /// <summary>
    /// O gateway recusou o cancelamento ou a cobrança não aceita esse caminho (cartão em análise,
    /// id legado, nenhum PIX aberto). Nada muda e a tela explica o motivo (409).
    /// </summary>
    public bool Conflict { get; init; }

    public string? ConflictReason { get; init; }

    public CancelSubscriptionChargePixResponseDto? Response { get; init; }
}
