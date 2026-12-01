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
    /// Cria um pagamento avulso no Mercado Pago (PIX ou cartão tokenizado pelo Payment Brick).
    /// A cobrança de assinatura chama sem <paramref name="storeId"/> para usar as credenciais de
    /// plataforma.
    /// </summary>
    Task<MercadoPagoPaymentResult> CreatePaymentAsync(
        MercadoPagoPaymentCreateRequest request,
        Guid? storeId = null,
        CancellationToken cancellationToken = default);
}
