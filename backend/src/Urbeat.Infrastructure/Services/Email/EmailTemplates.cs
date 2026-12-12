using System.Net;
using Urbeat.Domain.Entities;

namespace Urbeat.Infrastructure.Services.Email;

internal static class EmailTemplates
{
    public static (string Subject, string HtmlBody) BuildCustomerConfirmation(string confirmUrl)
    {
        const string subject = "Confirme seu e-mail no UrBeat";
        var html = BaseLayout(
            preheader: "Falta um clique para ativar sua conta.",
            title: "Bem-vindo(a) ao UrBeat!",
            greeting: "Olá!",
            body: """
                <p style="margin:0 0 16px 0;">Recebemos seu cadastro e estamos quase lá. Para começar a fazer pedidos, precisamos confirmar seu e-mail.</p>
                <p style="margin:0;">Clique no botão abaixo para ativar sua conta.</p>
                """,
            buttonText: "Confirmar meu e-mail",
            buttonUrl: confirmUrl,
            notice: "Por segurança, o link de confirmação expira em <strong>24 horas</strong>.",
            footer: """
                <p style="margin:0 0 8px 0;">Se você não criou uma conta no UrBeat, pode ignorar este e-mail com tranquilidade.</p>
                """);

        return (subject, html);
    }

    public static (string Subject, string HtmlBody) BuildSellerConfirmation(string confirmUrl)
    {
        const string subject = "Confirme seu e-mail no UrBeat — sua loja está quase pronta";
        var html = BaseLayout(
            preheader: "Falta um clique para liberar o painel da sua loja.",
            title: "Sua loja está quase pronta!",
            greeting: "Olá, vendedor(a)!",
            body: """
                <p style="margin:0 0 16px 0;">Recebemos o cadastro da sua loja no <strong>UrBeat</strong>. Para liberar o painel de vendas e começar a receber pedidos, confirme seu e-mail.</p>
                <p style="margin:0;">Clique no botão abaixo para ativar sua conta.</p>
                """,
            buttonText: "Confirmar e-mail da loja",
            buttonUrl: confirmUrl,
            notice: "Por segurança, o link de confirmação expira em <strong>24 horas</strong>.",
            footer: """
                <p style="margin:0 0 8px 0;">Se você não criou um cadastro de loja no UrBeat, pode ignorar este e-mail.</p>
                """);

        return (subject, html);
    }

    public static (string Subject, string HtmlBody) BuildPasswordReset(string userName, string resetLink)
    {        const string subject = "Recuperação de senha - UrBeat";
        var html = BaseLayout(
            preheader: "Crie uma nova senha para sua conta.",
            title: "Recuperação de senha",
            greeting: $"Olá, {userName}!",
            body: """
                <p style="margin:0 0 16px 0;">Recebemos uma solicitação para redefinir a senha da sua conta no <strong>UrBeat</strong>.</p>
                <p style="margin:0;">Clique no botão abaixo para criar uma nova senha.</p>
                """,
            buttonText: "Redefinir minha senha",
            buttonUrl: resetLink,
            notice: "Por segurança, o link de redefinição expira em <strong>1 hora</strong>.",
            footer: """
                <p style="margin:0 0 8px 0;">Se você não solicitou a recuperação de senha, ignore este e-mail. Sua senha permanecerá a mesma.</p>
                """);

        return (subject, html);
    }

    /// <summary>
    /// Role promotion e-mail. It is deliberately distinct from the registration confirmation and
    /// e-mail change messages: it explains that only the new role is being added, that no password
    /// is requested by e-mail and that the link is single-use for 30 minutes.
    /// </summary>
    public static (string Subject, string HtmlBody) BuildRolePromotionConfirmation(
        UserRoleType targetRole,
        string confirmUrl,
        int expiresMinutes)
    {
        var isSeller = targetRole == UserRoleType.Seller;
        var roleLabel = isSeller ? "lojista" : "cliente";
        var otherRoleLabel = isSeller ? "cliente" : "lojista";
        var subject = $"Confirme seu novo acesso de {roleLabel} no urbeat";

        var body = isSeller
            ? """
                <p style="margin:0 0 16px 0;">Foi solicitado o acréscimo de um acesso de lojista à sua conta urbeat usando este endereço de e-mail.</p>
                <p style="margin:0;">Para confirmar e ativar esse acesso, clique no botão abaixo.</p>
                """
            : """
                <p style="margin:0 0 16px 0;">Foi solicitado o acréscimo de um acesso de cliente à sua conta urbeat usando este endereço de e-mail.</p>
                <p style="margin:0;">Para confirmar e ativar esse acesso, clique no botão abaixo.</p>
                """;

        body += $$"""

            <p style="margin:24px 0 8px 0;font-weight:700;color:#18181B;">Essa confirmação:</p>
            <ul style="margin:0 0 16px 20px;padding:0;">
              <li>não altera seu acesso de {{otherRoleLabel}};</li>
              <li>não altera sua senha atual;</li>
              <li>não solicita sua senha por e-mail;</li>
              <li>permite que você use o urbeat também como {{roleLabel}}.</li>
            </ul>
            """;

        var html = BaseLayout(
            preheader: $"Confirme o novo acesso de {roleLabel} na sua conta urbeat.",
            title: $"Novo acesso de {roleLabel}",
            greeting: "Olá!",
            body: body,
            buttonText: $"Confirmar acesso de {roleLabel}",
            buttonUrl: confirmUrl,
            notice: $"Este link é válido por <strong>{expiresMinutes} minutos</strong> e pode ser usado apenas uma vez.",
            footer: $"""
                <p style="margin:0 0 8px 0;">Se você não solicitou esse acesso, ignore esta mensagem. Nenhuma alteração será realizada.</p>
                <p style="margin:0;">Por segurança, o urbeat nunca solicita sua senha por e-mail.</p>
                <p style="margin:16px 0 0 0;">Atenciosamente,<br />Equipe urbeat</p>
                """,
            signature: string.Empty);

        return (subject, html);
    }

    /// <summary>
    /// Administrative invitation e-mail. It states explicitly that no password was created and that
    /// the link is single-use for the configured lifetime.
    /// </summary>
    public static (string Subject, string HtmlBody) BuildAdminInvitation(string acceptUrl, int expiresHours)
    {
        const string subject = "Você foi convidado para administrar o urbeat";
        var html = BaseLayout(
            preheader: "Ative seu acesso administrativo ao urbeat.",
            title: "Convite de administrador",
            greeting: "Olá!",
            body: $"""
                <p style="margin:0 0 16px 0;">Um administrador do <strong>urbeat</strong> convidou este endereço para acessar o dashboard administrativo da plataforma.</p>
                <p style="margin:0 0 16px 0;"><strong>Nenhuma senha foi criada.</strong> Você mesmo define a sua senha ao abrir o link abaixo.</p>
                <p style="margin:0;">Este link é pessoal, de uso único e expira em <strong>{expiresHours} horas</strong>.</p>
                """,
            buttonText: "Criar minha senha de administrador",
            buttonUrl: acceptUrl,
            notice: $"Este link é válido por <strong>{expiresHours} horas</strong> e pode ser usado apenas uma vez.",
            footer: """
                <p style="margin:0 0 8px 0;">Se você não esperava este convite, ignore esta mensagem. Nenhuma conta será ativada.</p>
                <p style="margin:0;">Por segurança, o urbeat nunca solicita sua senha por e-mail.</p>
                <p style="margin:16px 0 0 0;">Atenciosamente,<br />Equipe urbeat</p>
                """,
            signature: string.Empty);

        return (subject, html);
    }

    /// <summary>
    /// Administrative password reset e-mail. The password is chosen on the site; it is never sent
    /// or requested by e-mail.
    /// </summary>
    public static (string Subject, string HtmlBody) BuildAdminPasswordReset(string resetUrl, int expiresMinutes)
    {
        const string subject = "Redefinição de senha de administrador no urbeat";
        var html = BaseLayout(
            preheader: "Crie uma nova senha para o acesso administrativo.",
            title: "Redefinição de senha de administrador",
            greeting: "Olá!",
            body: """
                <p style="margin:0 0 16px 0;">Recebemos uma solicitação para redefinir a senha do seu acesso administrativo ao <strong>urbeat</strong>.</p>
                <p style="margin:0;">Clique no botão abaixo para criar uma nova senha. Se não foi você, ignore este e-mail: sua senha atual continua válida.</p>
                """,
            buttonText: "Criar nova senha",
            buttonUrl: resetUrl,
            notice: $"Este link é válido por <strong>{expiresMinutes} minutos</strong> e pode ser usado apenas uma vez.",
            footer: """
                <p style="margin:0 0 8px 0;">Se você não solicitou esta redefinição, ignore esta mensagem.</p>
                <p style="margin:0;">Por segurança, o urbeat nunca solicita sua senha por e-mail.</p>
                <p style="margin:16px 0 0 0;">Atenciosamente,<br />Equipe urbeat</p>
                """,
            signature: string.Empty);

        return (subject, html);
    }

    public static (string Subject, string HtmlBody) BuildAdminEmailChangedToOldAddress(
        string newEmail,
        string loginUrl)
    {
        const string subject = "Seu e-mail de acesso administrativo ao urbeat foi alterado";
        var html = BaseLayout(
            preheader: "O e-mail de acesso administrativo foi alterado.",
            title: "E-mail de acesso alterado",
            greeting: "Olá!",
            body: $"""
                <p style="margin:0 0 16px 0;">O e-mail de acesso administrativo desta conta foi alterado para <strong>{WebUtility.HtmlEncode(newEmail)}</strong>.</p>
                <p style="margin:0;">As sessões anteriores foram encerradas. Se não reconhece esta alteração, procure outro administrador imediatamente.</p>
                """,
            buttonText: "Acessar o painel",
            buttonUrl: loginUrl,
            notice: "Este aviso é enviado ao endereço anterior por segurança.",
            footer: """
                <p style="margin:0;">Se você não reconhece esta alteração, procure outro administrador do urbeat.</p>
                """,
            signature: string.Empty);

        return (subject, html);
    }

    /// <summary>
    /// Monthly/annual subscription payment reminder. All dates come from the server already
    /// formatted on the São Paulo calendar; the plan amount is formatted in pt-BR.
    /// </summary>
    public static (string Subject, string HtmlBody) BuildSubscriptionPaymentReminder(
        string planName,
        decimal amount,
        string billingPeriodLabel,
        int daysUntilDue,
        string dueDateLabel,
        string paymentUrl)
    {
        var safePlanName = WebUtility.HtmlEncode(planName);
        var amountLabel = amount.ToString("C", System.Globalization.CultureInfo.GetCultureInfo("pt-BR"));
        var subject = daysUntilDue switch
        {
            1 => "Sua assinatura urbeat vence amanhã",
            > 1 => $"Faltam {daysUntilDue} dias para vencer sua assinatura urbeat",
            _ => "Sua assinatura urbeat vence hoje"
        };

        var title = daysUntilDue switch
        {
            1 => "Sua assinatura vence amanhã",
            > 1 => "Sua assinatura está perto de vencer",
            _ => "Sua assinatura vence hoje"
        };

        var html = BaseLayout(
            preheader: $"Pagamento da assinatura {billingPeriodLabel} de {amountLabel} vence em {dueDateLabel}.",
            title: title,
            greeting: "Olá, lojista!",
            body: $"""
                <p style="margin:0 0 16px 0;">O próximo pagamento da sua assinatura <strong>urbeat</strong> está chegando:</p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8FAF7;border:1px solid #E8EDE6;border-radius:12px;margin:0 0 20px 0;">
                  <tr>
                    <td style="padding:16px 20px;font-size:14px;line-height:1.7;color:#3F3F46;">
                      <strong>Plano:</strong> {safePlanName} ({billingPeriodLabel})<br />
                      <strong>Valor:</strong> {amountLabel}<br />
                      <strong>Vencimento:</strong> {dueDateLabel}
                    </td>
                  </tr>
                </table>
                <p style="margin:0;">Você pode pagar por <strong>PIX</strong> ou <strong>cartão de crédito</strong> em poucos cliques pelo painel.</p>
                """,
            buttonText: "Pagar minha assinatura",
            buttonUrl: paymentUrl,
            notice: "Após o vencimento a loja pode ser bloqueada para novos pedidos até a regularização.",
            footer: """
                <p style="margin:0 0 8px 0;">Se você já pagou, desconsidere esta mensagem — a confirmação chega em instantes pelo Mercado Pago.</p>
                <p style="margin:0;">Em caso de dúvida, fale com o suporte pelo painel do lojista.</p>
                """);

        return (subject, html);
    }

    /// <summary>
    /// Fatura vencida dentro da tolerância: o e-mail é o mesmo aviso que entra no sininho e
    /// informa o prazo antes do bloqueio da loja.
    /// </summary>
    public static (string Subject, string HtmlBody) BuildSubscriptionPaymentLate(
        string planName,
        decimal amount,
        string billingPeriodLabel,
        int daysLate,
        string dueDateLabel,
        string graceEndLabel,
        string paymentUrl)
    {
        var safePlanName = WebUtility.HtmlEncode(planName);
        var amountLabel = amount.ToString("C", System.Globalization.CultureInfo.GetCultureInfo("pt-BR"));
        var subject = daysLate == 1
            ? "Sua fatura venceu ontem"
            : $"Sua fatura está em atraso há {daysLate} dias";

        var html = BaseLayout(
            preheader: $"A fatura {billingPeriodLabel} de {amountLabel} venceu em {dueDateLabel} e continua em aberto.",
            title: "Sua fatura está em atraso",
            greeting: "Olá, lojista!",
            body: $"""
                <p style="margin:0 0 16px 0;">A fatura da sua assinatura <strong>urbeat</strong> venceu e ainda não foi identificada:</p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8FAF7;border:1px solid #E8EDE6;border-radius:12px;margin:0 0 20px 0;">
                  <tr>
                    <td style="padding:16px 20px;font-size:14px;line-height:1.7;color:#3F3F46;">
                      <strong>Plano:</strong> {safePlanName} ({billingPeriodLabel})<br />
                      <strong>Valor:</strong> {amountLabel}<br />
                      <strong>Vencimento:</strong> {dueDateLabel}
                    </td>
                  </tr>
                </table>
                <p style="margin:0;">Regularize até <strong>{graceEndLabel}</strong> para manter a loja recebendo pedidos.</p>
                """,
            buttonText: "Pagar minha assinatura",
            buttonUrl: paymentUrl,
            notice: "Passado esse prazo a loja pode ser bloqueada para novos pedidos até a regularização.",
            footer: """
                <p style="margin:0 0 8px 0;">Se você já pagou, desconsidere esta mensagem — a confirmação chega em instantes pelo Mercado Pago.</p>
                <p style="margin:0;">Em caso de dúvida, fale com o suporte pelo painel do lojista.</p>
                """);

        return (subject, html);
    }

    /// <summary>
    /// Loja bloqueada por inadimplência. O assunto é o mesmo título do aviso no sininho: o
    /// lojista reconhece o bloqueio pelo nome em qualquer canal.
    /// </summary>
    public static (string Subject, string HtmlBody) BuildSubscriptionPaymentBlocked(
        string planName,
        decimal amount,
        string billingPeriodLabel,
        string dueDateLabel,
        string paymentUrl)
    {
        const string subject = "Sua loja foi bloqueada por falta de pagamento";
        var safePlanName = WebUtility.HtmlEncode(planName);
        var amountLabel = amount.ToString("C", System.Globalization.CultureInfo.GetCultureInfo("pt-BR"));

        var html = BaseLayout(
            preheader: $"A assinatura {billingPeriodLabel} de {amountLabel} venceu em {dueDateLabel} e a loja foi bloqueada.",
            title: "Sua loja foi bloqueada",
            greeting: "Olá, lojista!",
            body: $"""
                <p style="margin:0 0 16px 0;">Não identificamos o pagamento da assinatura vencida e sua loja ficou bloqueada para novos pedidos:</p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8FAF7;border:1px solid #E8EDE6;border-radius:12px;margin:0 0 20px 0;">
                  <tr>
                    <td style="padding:16px 20px;font-size:14px;line-height:1.7;color:#3F3F46;">
                      <strong>Plano:</strong> {safePlanName} ({billingPeriodLabel})<br />
                      <strong>Valor:</strong> {amountLabel}<br />
                      <strong>Vencimento:</strong> {dueDateLabel}
                    </td>
                  </tr>
                </table>
                <p style="margin:0;">A loja volta a receber pedidos assim que o pagamento for confirmado.</p>
                """,
            buttonText: "Pagar minha assinatura",
            buttonUrl: paymentUrl,
            notice: "O bloqueio é levantado automaticamente após a conciliação do pagamento.",
            footer: """
                <p style="margin:0 0 8px 0;">Se você já pagou, a confirmação chega em instantes pelo Mercado Pago e a loja é liberada em seguida.</p>
                <p style="margin:0;">Em caso de dúvida, fale com o suporte pelo painel do lojista.</p>
                """);

        return (subject, html);
    }

    public static (string Subject, string HtmlBody) BuildAdminEmailChangedToNewAddress(
        string oldEmail,
        string loginUrl)
    {
        const string subject = "Seu novo e-mail de acesso administrativo ao urbeat";
        var html = BaseLayout(
            preheader: "Este endereço agora acessa o painel administrativo.",
            title: "Novo e-mail de acesso",
            greeting: "Olá!",
            body: $"""
                <p style="margin:0 0 16px 0;">Este endereço passou a ser o e-mail de acesso administrativo ao <strong>urbeat</strong>.</p>
                <p style="margin:0;">O endereço anterior era <strong>{WebUtility.HtmlEncode(oldEmail)}</strong>. Entre novamente no painel para iniciar uma nova sessão.</p>
                """,
            buttonText: "Entrar no painel",
            buttonUrl: loginUrl,
            notice: "As sessões anteriores foram encerradas por segurança.",
            footer: """
                <p style="margin:0;">Se você não reconhece esta alteração, procure outro administrador do urbeat.</p>
                """,
            signature: string.Empty);

        return (subject, html);
    }

    /// <summary>
    /// Comunicado manual do administrador para os lojistas. Título e mensagem são texto livre
    /// do painel administrativo e são codificados aqui antes de entrar no layout — sem isso um
    /// comunicado poderia injetar markup no e-mail. Quebras de linha viram parágrafos visíveis.
    /// </summary>
    public static (string Subject, string HtmlBody) BuildPlatformAnnouncement(
        string title,
        string message,
        string actionUrl)
    {
        var normalizedTitle = string.Join(
            ' ',
            title.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        var subject = string.IsNullOrWhiteSpace(normalizedTitle)
            ? "Comunicado UrBeat"
            : normalizedTitle;
        var safeMessage = WebUtility
            .HtmlEncode(message.Replace("\r\n", "\n"))
            .Replace("\n", "<br />");

        var html = BaseLayout(
            preheader: WebUtility.HtmlEncode(normalizedTitle),
            title: WebUtility.HtmlEncode(normalizedTitle),
            greeting: "Olá, lojista!",
            body: $"""
                <p style="margin:0 0 16px 0;">{safeMessage}</p>
                """,
            buttonText: "Abrir o painel",
            buttonUrl: actionUrl,
            notice: "Este comunicado foi enviado pela equipe UrBeat.",
            footer: """
                <p style="margin:0;">Dúvidas? Fale com o suporte pelo painel do lojista.</p>
                """);

        return (subject, html);
    }

    private static string BaseLayout(
        string preheader,
        string title,
        string greeting,
        string body,
        string buttonText,
        string buttonUrl,
        string notice,
        string footer,
        string signature = "— Equipe UrBeat")
    {
        var signatureHtml = string.IsNullOrWhiteSpace(signature)
            ? string.Empty
            : $"<p style=\"margin:12px 0 0 0;font-weight:700;color:#18181B;\">{signature}</p>";

        // The confirmation URL is the only attacker-influenced fragment (opaque token) rendered in
        // the template. Encode it so a malformed link can never inject markup into the e-mail.
        var safeButtonUrl = WebUtility.HtmlEncode(buttonUrl);
        var safeButtonText = WebUtility.HtmlEncode(buttonText);

        return $$"""
            <!DOCTYPE html>
            <html lang="pt-BR">
            <head>
              <meta charset="UTF-8" />
              <meta name="viewport" content="width=device-width,initial-scale=1.0" />
              <meta name="x-apple-disable-message-reformatting" />
              <title>{{title}}</title>
              <!-- Preheader (pré-visualização do e-mail) -->
              <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">
                {{preheader}}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
              </div>
            </head>
            <body style="margin:0;padding:0;background:#F4F6F3;font-family:'Plus Jakarta Sans','Segoe UI',Helvetica,Arial,sans-serif;color:#3F3F46;-webkit-font-smoothing:antialiased;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F4F6F3;padding:40px 16px;">
                <tr>
                  <td align="center">
                    <!-- ══ Cartão principal ══ -->
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background:#FFFFFF;border:1px solid #E8EDE6;border-radius:20px;overflow:hidden;box-shadow:0 8px 28px rgba(20,30,20,0.06);">

                      <!-- ══ Cabeçalho ══ -->
                      <tr>
                        <td style="padding:32px 40px 0 40px;text-align:left;border-top:4px solid #6EAF4A;">
                          <img src="https://www.urbeat.com.br/assets/images/urbeat-logo.jpg" alt="UrBeat" width="132" style="height:auto;width:132px;display:block;border:0;" />
                        </td>
                      </tr>

                      <!-- ══ Título e saudação ══ -->
                      <tr>
                        <td style="padding:28px 40px 0 40px;">
                          <h1 style="margin:0 0 10px 0;font-size:26px;line-height:1.25;font-weight:800;color:#18181B;letter-spacing:-0.02em;">{{title}}</h1>
                          <p style="margin:0;font-size:15px;color:#71717A;">{{greeting}}</p>
                        </td>
                      </tr>

                      <!-- ══ Corpo ══ -->
                      <tr>
                        <td style="padding:20px 40px 0 40px;font-size:15px;line-height:1.65;color:#3F3F46;">
                          {{body}}
                        </td>
                      </tr>

                      <!-- ══ Botão CTA ══ -->
                      <tr>
                        <td align="left" style="padding:28px 40px 8px 40px;">
                          <a href="{{safeButtonUrl}}" style="display:inline-block;background:#6EAF4A;color:#FFFFFF;text-decoration:none;padding:15px 30px;border-radius:999px;font-weight:700;font-size:15px;letter-spacing:0.01em;">{{safeButtonText}} &rarr;</a>
                        </td>
                      </tr>

                      <!-- ══ Aviso (prazo do link) ══ -->
                      <tr>
                        <td style="padding:20px 40px 0 40px;">
                          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#E8F5E9;border:1px solid rgba(110,175,74,0.25);border-radius:12px;">
                            <tr>
                              <td style="padding:12px 16px;font-size:13px;line-height:1.55;color:#2E7D32;">
                                <span style="font-weight:700;">&#9432;</span>&nbsp; {{notice}}
                              </td>
                            </tr>
                          </table>
                        </td>
                      </tr>

                      <!-- ══ Link alternativo ══ -->
                      <tr>
                        <td style="padding:24px 40px 0 40px;color:#71717A;font-size:13px;line-height:1.55;">
                          <p style="margin:0 0 6px 0;">Se o botão não funcionar, copie e cole o link abaixo no seu navegador:</p>
                          <p style="margin:0;word-break:break-all;color:#2E7D32;"><a href="{{safeButtonUrl}}" style="color:#2E7D32;">{{safeButtonUrl}}</a></p>
                        </td>
                      </tr>

                      <!-- ══ Rodapé ══ -->
                      <tr>
                        <td style="padding:28px 40px 32px 40px;">
                          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                            <tr>
                              <td style="border-top:1px solid #E8EDE6;padding-top:20px;color:#71717A;font-size:13px;line-height:1.6;">
                                {{footer}}
                                {{signatureHtml}}
                                <p style="margin:8px 0 0 0;color:#A1A1AA;font-size:12px;">UrBeat &middot; Seu delivery, seu lucro.</p>
                              </td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                    </table>

                    <!-- ══ Nota de rodapé externo ══ -->
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;">
                      <tr>
                        <td style="padding:18px 8px 0 8px;text-align:center;color:#A1A1AA;font-size:12px;line-height:1.5;">
                          &copy; {{DateTime.UtcNow.Year}} UrBeat &middot; Rio das Ostras, RJ, Brasil
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </body>
            </html>
            """;
    }
}
