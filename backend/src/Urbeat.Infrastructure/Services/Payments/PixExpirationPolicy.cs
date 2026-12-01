namespace Urbeat.Infrastructure.Services.Payments;

using Urbeat.Application.SystemParameters;

/// <summary>
/// Faixa que a Orders API aceita para a expiração do PIX (30 minutos a 30 dias) e conversão para
/// duração ISO 8601. O adapter usa o **mesmo** valor resolvido no corpo enviado e no fallback de
/// vencimento local, para o banco nunca considerar a cobrança vencida enquanto o gateway ainda
/// aceita o PIX.
/// </summary>
internal static class PixExpirationPolicy
{
    internal const int GatewayMinimumMinutes = SystemParameterCatalog.MercadoPagoPixExpirationMinimumMinutes;
    internal const int GatewayMaximumMinutes = SystemParameterCatalog.MercadoPagoPixExpirationMaximumMinutes;
    internal const int GatewayDefaultMinutes = 24 * 60;

    /// <param name="SendMinutes">Valor a enviar em <c>expiration_time</c>; nulo = não enviar.</param>
    /// <param name="FallbackMinutes">Duração usada quando o gateway não devolve a expiração.</param>
    /// <param name="WasClamped">O valor configurado estava fora da faixa do gateway.</param>
    internal readonly record struct Resolution(int? SendMinutes, int FallbackMinutes, bool WasClamped);

    /// <summary>
    /// Resolve a configuração operacional para o par (valor enviado, fallback local). Zero ou
    /// negativo significa "não configurado": nada é enviado e o gateway mantém o padrão de 24 h,
    /// que é também o fallback. Fora da faixa documentada o valor é limitado à borda mais próxima
    /// em vez de recusado: uma variável de ambiente mal digitada não pode impedir a API de subir,
    /// e enviar <c>PT10M</c> teria o gateway recusando o pagamento inteiro.
    /// </summary>
    internal static Resolution Resolve(int configuredMinutes)
    {
        if (configuredMinutes <= 0)
        {
            return new Resolution(null, GatewayDefaultMinutes, WasClamped: false);
        }

        var clamped = Math.Clamp(configuredMinutes, GatewayMinimumMinutes, GatewayMaximumMinutes);
        return new Resolution(clamped, clamped, WasClamped: clamped != configuredMinutes);
    }

    /// <summary>
    /// Duração ISO 8601 aceita pelo gateway (<c>PT30M</c>, <c>PT1H30M</c>, <c>PT24H</c>). Sempre
    /// em horas e minutos: dias (<c>P1D</c>) também são válidos, mas o parser de horas é o mesmo
    /// caminho que a homologação valida.
    /// </summary>
    internal static string ToIso8601Duration(int totalMinutes)
    {
        var hours = totalMinutes / 60;
        var minutes = totalMinutes % 60;

        if (hours == 0)
        {
            return $"PT{minutes}M";
        }

        return minutes == 0 ? $"PT{hours}H" : $"PT{hours}H{minutes}M";
    }
}
