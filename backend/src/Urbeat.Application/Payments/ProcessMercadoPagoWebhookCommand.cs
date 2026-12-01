using Urbeat.Application.DTOs;
using MediatR;

namespace Urbeat.Application.Payments;

/// <summary>
/// Notificação de pagamento do Mercado Pago. <paramref name="DataId"/> é o <c>data.id</c> da
/// query — o único id coberto pela assinatura — e por isso tem precedência sobre o id do corpo.
/// </summary>
public sealed record ProcessMercadoPagoWebhookCommand(string RawPayload, string? IpAddress, string? DataId = null)
    : IRequest<ProcessWebhookResultDto>;
