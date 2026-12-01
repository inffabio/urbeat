using System.Net;

namespace Urbeat.Infrastructure.Services.Payments;

/// <summary>
/// Conflito devolvido pela Orders API (<c>409</c>). Carrega o <c>code</c> do primeiro item de
/// <c>errors</c> para que o serviço de assinatura possa distinguir, por exemplo,
/// <c>order_inconsistent_state</c> — em que o Mercado Pago instrui usar outra chave de
/// idempotência — de um conflito genérico.
/// </summary>
/// <remarks>
/// Deriva de <see cref="HttpRequestException"/> para manter compatibilidade com os pontos que já
/// tratam falhas do gateway por esse tipo; capturas específicas precisam vir antes.
/// </remarks>
public sealed class MercadoPagoOrderConflictException : HttpRequestException
{
    public MercadoPagoOrderConflictException(string code, string rawPayload)
        : base($"Mercado Pago order conflict ({code}): {rawPayload}", inner: null, HttpStatusCode.Conflict)
    {
        Code = code;
    }

    /// <summary>Código do primeiro erro devolvido pelo gateway, por exemplo <c>order_inconsistent_state</c>.</summary>
    public string Code { get; }
}
