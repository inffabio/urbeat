using Urbeat.Application.DTOs;

namespace Urbeat.Application.Interfaces;

public interface IPaymentWebhookService
{
    /// <summary>
    /// <paramref name="notificationDataId"/> é o <c>data.id</c> da query assinada; quando informado,
    /// identifica o pagamento a processar e prevalece sobre o id lido do corpo.
    /// </summary>
    Task<ProcessWebhookResultDto> ProcessMercadoPagoWebhookAsync(
        string rawPayload,
        string? ipAddress,
        string? notificationDataId = null,
        CancellationToken cancellationToken = default);
}
