using Urbeat.Domain.Entities;

namespace Urbeat.Application.DTOs;

/// <summary>
/// Estado da cobrança de assinatura exibido ao lojista. É também a resposta do
/// polling usado pela tela enquanto o PIX aguarda pagamento.
/// </summary>
public sealed class CurrentSubscriptionChargeDto
{
    public Guid ChargeId { get; init; }

    public string PlanName { get; init; } = string.Empty;

    public decimal Amount { get; init; }

    public SubscriptionBillingPeriod BillingPeriod { get; init; }

    public SellerSubscriptionChargeStatus Status { get; init; }

    /// <summary>Rótulo pronto para exibição (pt-BR).</summary>
    public string StatusLabel { get; init; } = string.Empty;

    public DateTime DueDateUtc { get; init; }

    public DateTime BillingPeriodStartUtc { get; init; }

    public DateTime BillingPeriodEndUtc { get; init; }

    /// <summary>Data de vencimento no fuso de São Paulo, pronta para exibição.</summary>
    public string DueDateLabel { get; init; } = string.Empty;

    /// <summary>Verdadeiro somente quando a cobrança ainda aceita um novo pagamento.</summary>
    public bool IsPayable { get; init; }

    public string? GatewayPaymentId { get; init; }

    public string? GatewayPaymentMethodId { get; init; }

    public string? GatewayPaymentTypeId { get; init; }

    public string? GatewayStatus { get; init; }

    public string? GatewayStatusDetail { get; init; }

    public string? QrCode { get; init; }

    public string? QrCodeBase64 { get; init; }

    public string? TicketUrl { get; init; }

    public DateTime? PaymentExpiresAtUtc { get; init; }

    public DateTime? PaidAtUtc { get; init; }

    /// <summary>
    /// Verdadeiro quando a cobrança pertence ao ambiente de teste (sandbox) do Mercado Pago; a tela
    /// exibe o aviso de que nenhuma cobrança real está sendo feita.
    /// </summary>
    public bool IsSandbox { get; init; }
}
