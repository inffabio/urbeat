namespace Urbeat.Application.Subscriptions;

/// <summary>
/// Cobrança de assinatura localizada pelo id do pagamento no gateway. Leva o
/// ambiente junto porque, no sandbox, a releitura do pagamento precisa usar a
/// credencial de teste: o mesmo id não existe no ambiente de produção.
/// </summary>
public sealed record SubscriptionChargeLookup(Guid ChargeId, bool IsSandbox);
