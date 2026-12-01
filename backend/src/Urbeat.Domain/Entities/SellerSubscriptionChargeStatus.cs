namespace Urbeat.Domain.Entities;

/// <summary>
/// Estados da cobrança local de assinatura. <see cref="AwaitingGateway"/> é
/// mantido com o valor 1 porque linhas existentes já o persistem.
/// </summary>
public enum SellerSubscriptionChargeStatus
{
    /// <summary>
    /// Nenhum pagamento foi enviado ao gateway ainda: estado inicial da carga criada na
    /// contratação/renovação local e de linhas legadas anteriores à integração.
    /// </summary>
    AwaitingGateway = 1,

    /// <summary>Existe pagamento no gateway aguardando confirmação (PIX/ cartão em análise).</summary>
    Pending = 2,

    /// <summary>Pagamento confirmado.</summary>
    Paid = 3,

    /// <summary>Recusado, estornado ou contestado; detalhe em <c>GatewayStatusDetail</c>.</summary>
    Failed = 4,

    /// <summary>
    /// Cobrança anulada: não é pagável mesmo que o vencimento esteja no futuro. Nenhum fluxo
    /// automático atribui este estado hoje — o PIX vencido continua <see cref="Pending"/> com
    /// <c>PaymentExpiresAtUtc</c> no passado (e por isso pagável), e um pagamento substituído
    /// continua na mesma linha com o id do pagamento novo. O estado existe para que um
    /// cancelamento explícito (administrativo) aposente a cobrança sem apagá-la do histórico;
    /// as consultas de cobrança em aberto e o cálculo de "pagável" já o excluem.
    /// </summary>
    Cancelled = 5
}
