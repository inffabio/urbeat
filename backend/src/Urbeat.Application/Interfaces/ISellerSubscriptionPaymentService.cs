using Urbeat.Application.DTOs;

namespace Urbeat.Application.Interfaces;

/// <summary>
/// Pagamento da mensalidade da loja. O valor cobrado é sempre o da cobrança
/// persistida; o cliente só escolhe a forma de pagamento (PIX ou cartão do
/// Payment Brick).
/// </summary>
public interface ISellerSubscriptionPaymentService
{
    /// <summary>
    /// Dados para montar o Payment Brick do cartão. Retorna <see langword="null"/>
    /// quando a cobrança não existe para este lojista ou não está pagável.
    /// </summary>
    Task<SubscriptionPaymentBrickConfigurationDto?> GetPaymentBrickConfigurationAsync(
        Guid sellerUserId,
        Guid chargeId,
        CancellationToken cancellationToken = default);

    /// <summary>Cria o pagamento no gateway e reconcilia a cobrança no mesmo passo.</summary>
    Task<CreateSubscriptionChargePaymentResultDto> CreatePaymentAsync(
        Guid sellerUserId,
        Guid chargeId,
        CreateSubscriptionChargePaymentRequestDto request,
        string? ipAddress,
        CancellationToken cancellationToken = default);

    /// <summary>Estado atual da cobrança para o polling da tela.</summary>
    Task<CurrentSubscriptionChargeDto?> GetChargeAsync(
        Guid sellerUserId,
        Guid chargeId,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Consulta ativamente o Mercado Pago pelo pagamento da cobrança e aplica o estado devolvido,
    /// para o botão "Já paguei, verificar agora" não depender do webhook. Reler o banco não
    /// confirma nada: sem job de reconhecimento, a notificação assíncrona é o único outro caminho.
    /// </summary>
    Task<VerifySubscriptionChargeResultDto> VerifyChargeAsync(
        Guid sellerUserId,
        Guid chargeId,
        string? ipAddress,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Cancela no Mercado Pago o PIX ainda em aberto para liberar o pagamento com cartão sem
    /// esperar a expiração. Só age sobre cobrança <c>Pending</c> criada pela Orders API; nos demais
    /// estados é idempotente ou responde conflito. Cobrança já paga continua paga — dinheiro
    /// recebido nunca é descartado.
    /// </summary>
    Task<CancelSubscriptionChargePixResultDto> CancelPixAsync(
        Guid sellerUserId,
        Guid chargeId,
        string? ipAddress,
        CancellationToken cancellationToken = default);
}
