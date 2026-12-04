using Urbeat.Application.Subscriptions;

namespace Urbeat.Application.Interfaces;

/// <summary>
/// Aplica o estado de um pagamento do gateway à cobrança de assinatura
/// correspondente. É o único ponto que transiciona a cobrança para pago/falho,
/// usado tanto pela resposta síncrona da criação do pagamento quanto pelo
/// webhook — por isso a idempotência é protegida por
/// <c>SubscriptionWebhookEvents</c>.
/// </summary>
public interface ISubscriptionPaymentReconciler
{
    /// <summary>
    /// Busca a cobrança cujo pagamento no gateway tem o id informado, junto do ambiente em que o
    /// pagamento vive. O <c>IsSandbox</c> é o que permite reler o pagamento pela credencial certa.
    /// </summary>
    Task<SubscriptionChargeLookup?> FindChargeIdByGatewayPaymentIdAsync(
        string paymentId,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Reconcilia o pagamento com a cobrança. Não chama <c>SaveChanges</c>: quem
    /// chama mantém a transação. Retorna <see langword="false"/> quando nada foi
    /// aplicado (replay, cobrança inexistente, valor divergente ou transição
    /// proibida).
    /// </summary>
    Task<bool> ApplyAsync(
        Guid chargeId,
        SubscriptionGatewayPayment payment,
        string? ipAddress,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Reconcilia pelo <c>external_reference</c> do pagamento, usado quando a
    /// resposta da criação se perdeu e a cobrança ainda não tem
    /// <c>GatewayPaymentId</c>. Retorna <see langword="false"/> quando o
    /// pagamento não pertence a uma cobrança de assinatura.
    /// </summary>
    Task<bool> TryApplyByExternalReferenceAsync(
        SubscriptionGatewayPayment payment,
        string? ipAddress,
        CancellationToken cancellationToken = default);
}
