namespace Urbeat.Domain.Entities;

/// <summary>
/// Cobrança local de assinatura. É uma cobrança avulsa por ciclo: quando o
/// lojista paga, o gateway cria um pagamento (PIX ou cartão) no Mercado Pago e
/// os identificadores ficam registrados aqui. A cobrança nasce em
/// <see cref="SellerSubscriptionChargeStatus.AwaitingGateway"/> e passa a
/// <see cref="SellerSubscriptionChargeStatus.Pending"/> quando o gateway
/// devolve um pagamento aguardando confirmação.
/// </summary>
public sealed class SellerSubscriptionCharge : BaseEntity
{
    public Guid SellerUserId { get; set; }

    public Guid StoreId { get; set; }

    public Guid? SubscriptionId { get; set; }

    public Guid? PlanId { get; set; }

    public string PlanNameSnapshot { get; set; } = string.Empty;

    public decimal Amount { get; set; }

    public SubscriptionBillingPeriod BillingPeriod { get; set; }

    public SellerSubscriptionChargeStatus Status { get; set; } = SellerSubscriptionChargeStatus.AwaitingGateway;

    public DateTime DueDateUtc { get; set; }

    public DateTime BillingPeriodStartUtc { get; set; }

    public DateTime BillingPeriodEndUtc { get; set; }

    /// <summary>
    /// Chave idempotente da criação (por exemplo, a primeira cobrança de uma
    /// loja ou a cobrança de um ciclo). Impede duplicidade quando a operação é
    /// repetida.
    /// </summary>
    public string IdempotencyKey { get; set; } = string.Empty;

    /// <summary>Provider do pagamento vigente, por exemplo <c>MercadoPago</c>.</summary>
    public string? Gateway { get; set; }

    /// <summary>Identificador do pagamento no gateway; é a chave do webhook.</summary>
    public string? GatewayPaymentId { get; set; }

    /// <summary>Meio de pagamento informado pelo gateway (<c>pix</c>, <c>visa</c>, ...).</summary>
    public string? GatewayPaymentMethodId { get; set; }

    /// <summary>Tipo de pagamento informado pelo gateway (<c>bank_transfer</c>, <c>credit_card</c>).</summary>
    public string? GatewayPaymentTypeId { get; set; }

    /// <summary>Status bruto devolvido pelo gateway.</summary>
    public string? GatewayStatus { get; set; }

    /// <summary>Detalhe bruto do status devolvido pelo gateway.</summary>
    public string? GatewayStatusDetail { get; set; }

    /// <summary>Código PIX copia-e-cola, quando o pagamento é por PIX.</summary>
    public string? QrCode { get; set; }

    /// <summary>Imagem do QR Code em base64, quando o pagamento é por PIX.</summary>
    public string? QrCodeBase64 { get; set; }

    /// <summary>URL do comprovante/checkout do gateway.</summary>
    public string? TicketUrl { get; set; }

    /// <summary>Expiração do pagamento no gateway (PIX).</summary>
    public DateTime? PaymentExpiresAtUtc { get; set; }

    public DateTime? PaidAtUtc { get; set; }

    /// <summary>
    /// Indica que a tentativa de pagamento desta cobrança foi enviada ao ambiente de teste
    /// (sandbox) do Mercado Pago e, portanto, não representa dinheiro real. É o que permite reler o
    /// pagamento pela credencial certa — verificação manual, cancelamento do PIX e webhook — já que
    /// o mesmo id não existe nos dois ambientes.
    /// </summary>
    public bool IsSandbox { get; set; }

    /// <summary>
    /// Marca o envio do e-mail de lembrete para não repetir a mensagem no mesmo
    /// ciclo. Diferente do <c>LastNotifiedAtUtc</c> da notificação in-app.
    /// </summary>
    public DateTime? ReminderEmailSentAtUtc { get; set; }

    /// <summary>
    /// Marca da tentativa de pagamento usada na chave de idempotência enviada ao gateway. Avança
    /// quando o gateway recusa a tentativa (nada foi criado) e quando uma order fica inconsistente;
    /// falha de transporte não avança, para que uma order eventualmente criada seja deduplicada.
    /// </summary>
    public DateTime? LastPaymentAttemptAtUtc { get; set; }

    /// <summary>
    /// Token de concorrência otimista. O webhook, a resposta síncrona e o polling
    /// podem reconciliar a mesma cobrança em paralelo; sem o token, a última
    /// gravação venceria em silêncio e um evento atrasado de <c>in_process</c>
    /// poderia rebaixar uma cobrança já paga. A gravação perdedora lança
    /// <see cref="Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException"/> e o
    /// chamador relê o estado em vez de sobrescrevê-lo.
    /// </summary>
    public Guid ConcurrencyStamp { get; set; } = Guid.CreateVersion7();
}
