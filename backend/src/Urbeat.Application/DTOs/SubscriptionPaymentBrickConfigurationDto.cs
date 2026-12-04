namespace Urbeat.Application.DTOs;

/// <summary>
/// Configuração que a tela usa para montar o Payment Brick do Mercado Pago. A
/// chave pública não é segredo; o access token e o segredo do webhook nunca saem
/// do servidor.
/// </summary>
public sealed class SubscriptionPaymentBrickConfigurationDto
{
    public required string PublicKey { get; init; }

    public Guid ChargeId { get; init; }

    public string PlanName { get; init; } = string.Empty;

    public decimal Amount { get; init; }

    /// <summary>Valor em centavos, formato esperado pelo Brick quando o preço é fixo.</summary>
    public long AmountInCents { get; init; }

    public string PayerEmail { get; init; } = string.Empty;

    public string? PayerFirstName { get; init; }

    public string? PayerLastName { get; init; }

    /// <summary>Máximo de parcelas oferecido no Brick.</summary>
    public int MaxInstallments { get; init; }

    /// <summary>
    /// Verdadeiro quando a configuração vem do ambiente de teste do Mercado Pago. A tela exibe o
    /// aviso de que nenhuma cobrança real será feita.
    /// </summary>
    public bool IsSandbox { get; init; }
}
