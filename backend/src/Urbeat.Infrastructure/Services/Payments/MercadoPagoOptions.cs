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
    /// Liga o modo sandbox das cobranças de assinatura. Quando true, toda cobrança de assinatura
    /// criada passa a gravar <c>SellerSubscriptionCharge.IsSandbox = true</c> e a usar exclusivamente
    /// as credenciais <c>Sandbox*</c> abaixo — nunca as credenciais de produção. Os pagamentos de
    /// pedido de loja continuam intocados. Defaults to false.
    /// </summary>
    public bool SandboxEnabled { get; init; }

    /// <summary>
    /// Access Token do ambiente de teste da aplicação (Orders API: começa com <c>APP_USR</c>, como
    /// o de produção, mas é gerado na aba "Teste" do painel). Obrigatório quando
    /// <see cref="SandboxEnabled"/> está ligado: o adapter nunca cai no <see cref="AccessToken"/>,
    /// para que uma configuração incompleta falhe em vez de cobrar dinheiro real.
    /// </summary>
    public string SandboxAccessToken { get; init; } = string.Empty;

    /// <summary>
    /// Public Key do ambiente de teste, entregue ao Payment Brick no navegador. Não é segredo,
    /// mas precisa ser a chave do mesmo ambiente do <see cref="SandboxAccessToken"/>.
    /// </summary>
    public string SandboxPublicKey { get; init; } = string.Empty;

    /// <summary>
    /// Segredo de webhooks do ambiente de teste. O webhook aceita a assinatura de produção
    /// <em>ou</em> a de test, então este valor pode ficar vazio quando o mesmo segredo assina os
    /// dois ambientes.
    /// </summary>
    public string SandboxWebhooksSecret { get; init; } = string.Empty;

    /// <summary>
    /// E-mail do comprador de teste que paga as cobranças em sandbox. O Mercado Pago exige que o
    /// pagador seja uma conta de teste (sufixo <c>@testuser.com</c>); a conta da loja é usada só
    /// para criar a order. Vazio desabilita o modo sandbox com erro explícito.
    /// </summary>
    public string SandboxPayerEmail { get; init; } = string.Empty;

    public string SandboxPayerFirstName { get; init; } = string.Empty;

    public string SandboxPayerLastName { get; init; } = string.Empty;

    /// <summary>
    /// CPF do comprador de teste, usado no PIX (o gateway só cria PIX em sandbox com
    /// identificação do pagador). O número oficial de teste do Mercado Pago é <c>12345678909</c>.
    /// </summary>
    public string SandboxPayerCpf { get; init; } = "12345678909";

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
