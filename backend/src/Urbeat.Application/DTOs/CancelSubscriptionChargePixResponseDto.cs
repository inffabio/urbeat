namespace Urbeat.Application.DTOs;

/// <summary>
/// Resposta de <c>POST /api/subscriptions/charges/{chargeId}/pix/cancel</c>. Repetir a chamada é
/// seguro: quando o PIX já foi cancelado a cobrança volta em <c>AwaitingGateway</c> e o gateway não
/// é consultado de novo.
/// </summary>
public sealed class CancelSubscriptionChargePixResponseDto
{
    /// <summary>Estado persistido da cobrança depois da operação — sempre relido do banco.</summary>
    public required CurrentSubscriptionChargeDto Charge { get; init; }

    /// <summary>O cancelamento foi enviado ao Mercado Pago e o estado aplicado veio da consulta seguinte.</summary>
    public bool GatewayChecked { get; init; }

    /// <summary>O PIX foi de fato cancelado e a cobrança voltou a aceitar um novo pagamento.</summary>
    public bool Cancelled { get; init; }

    /// <summary>A cobrança terminou paga — inclusive quando o PIX já estava pago antes do cancelamento.</summary>
    public bool PaymentConfirmed { get; init; }

    /// <summary>Mensagem informativa para a tela; nunca é erro de formulário.</summary>
    public string? Notice { get; init; }
}
