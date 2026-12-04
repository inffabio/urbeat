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
        bool useSandbox = false,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Cria um pagamento avulso pela Orders API (<c>POST /v1/orders</c>) — PIX ou cartão
    /// tokenizado pelo Payment Brick. Usa sempre as credenciais de plataforma: é o caminho da
    /// cobrança de assinatura, que nunca pertence a um gateway de loja. Com <paramref name="useSandbox"/>
    /// usa somente as credenciais de teste; nunca cai no token de produção.
    /// </summary>
    Task<MercadoPagoOrderPaymentResult> CreateOrderPaymentAsync(
        MercadoPagoOrderPaymentRequest request,
        bool useSandbox = false,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Lê uma order em <c>GET /v1/orders/{id}</c> e devolve o status já normalizado para o
    /// vocabulário da assinatura.
    /// </summary>
    Task<MercadoPagoOrderDetails> GetOrderDetailsAsync(
        string orderId,
        bool useSandbox = false,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Cancela uma order em <c>POST /v1/orders/{id}/cancel</c> e devolve o estado autoritativo do
    /// <c>GET</c> seguinte. O Mercado Pago só cancela while a order está em <c>action_required</c>;
    /// recusas terminais (<c>cannot_cancel_order</c>, <c>order_already_canceled</c>) também caem no
    /// <c>GET</c>, que revela se o PIX já tinha sido pago.
    /// </summary>
    Task<MercadoPagoOrderDetails> CancelOrderAsync(
        string orderId,
        bool useSandbox = false,
        CancellationToken cancellationToken = default);
}
