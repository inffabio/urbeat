namespace Urbeat.Infrastructure.Services.Payments;

public interface IMercadoPagoCheckoutAdapter
{
    Task<MercadoPagoCheckoutCreateResponse> CreateCheckoutAsync(
        MercadoPagoCheckoutCreateRequest request,
        Guid? storeId = null,
        CancellationToken cancellationToken = default);

    Task<MercadoPagoPaymentDetails> GetPaymentDetailsAsync(
        string transactionId,
        Guid? storeId = null,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Cria um pagamento avulso pela Orders API (<c>POST /v1/orders</c>) — PIX ou cartão
    /// tokenizado pelo Payment Brick. Usa sempre as credenciais de plataforma: é o caminho da
    /// cobrança de assinatura, que nunca pertence a um gateway de loja.
    /// </summary>
    Task<MercadoPagoOrderPaymentResult> CreateOrderPaymentAsync(
        MercadoPagoOrderPaymentRequest request,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Lê uma order em <c>GET /v1/orders/{id}</c> e devolve o status já normalizado para o
    /// vocabulário da assinatura.
    /// </summary>
    Task<MercadoPagoOrderDetails> GetOrderDetailsAsync(
        string orderId,
        CancellationToken cancellationToken = default);
}
