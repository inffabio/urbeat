namespace Urbeat.Infrastructure.Services.Payments;

public sealed class MercadoPagoOptions
{
    public const string SectionName = "MercadoPago";

    public string BaseUrl { get; init; } = "https://api.mercadopago.com";

    public string AccessToken { get; init; } = string.Empty;

    /// <summary>
    /// Chave pública da aplicação, usada no navegador pelo Payment Brick. Não é segredo.
    /// </summary>
    public string PublicKey { get; init; } = string.Empty;

    /// <summary>
    /// Segredo exclusivo de assinatura de webhooks gerado no painel do Mercado Pago. Diferente do
    /// Access Token. Vazio desativa a validação (com aviso no log).
    /// </summary>
    public string WebhooksSecret { get; init; } = string.Empty;

    public string? NotificationUrl { get; init; }

    public string? SuccessUrl { get; init; }

    public string? FailureUrl { get; init; }

    public string? PendingUrl { get; init; }

    /// <summary>
    /// When true, the adapter may synthesize fake checkout/payment responses if no access token is
    /// configured. Defaults to false so production never falls back to a simulated approval; enable
    /// it only in Development and tests.
    /// </summary>
    public bool AllowSimulation { get; init; }

    /// <summary>
    /// Minutos de validade do PIX enviados em <c>transactions.payments[].expiration_time</c>.
    /// 0 (padrão) não envia o campo e mantém o padrão do gateway (24 h), que também é o fallback
    /// local de vencimento. Valores fora de 30–43200 minutos (30 min–30 dias) são limitados à faixa
    /// aceita pelo gateway, com aviso no log. Homologação usa 30 para o PIX vencer rápido e liberar
    /// a nova tentativa (por exemplo, o teste do cartão).
    /// <para>
    /// É apenas o valor inicial: o parâmetro de dashboard
    /// <c>Payment.MercadoPagoPixExpirationMinutes</c> prevalece quando existe (ele é semeado a
    /// partir desta configuração e pode ser alterado sem deploy).
    /// </para>
    /// </summary>
    public int PixExpirationMinutes { get; init; }
}
