namespace Urbeat.Domain.Services;

using Urbeat.Domain.Entities;

/// <summary>
/// Cálculos de cobrança da assinatura. Todas as datas retornadas são UTC e o
/// servidor é a única autoridade sobre trial, vencimento e janela cobrada.
/// </summary>
public static class SubscriptionBillingCalculator
{
    public static DateTime CalculateFirstChargeDueUtc(int trialDays, DateTime subscriptionStartUtc, DateTime nowUtc)
    {
        if (trialDays <= 0)
        {
            return nowUtc;
        }

        var trialEndUtc = subscriptionStartUtc.AddDays(trialDays);
        return trialEndUtc > nowUtc ? trialEndUtc : nowUtc;
    }

    public static DateTime CalculatePeriodEndUtc(DateTime startUtc, SubscriptionBillingPeriod period)
        => period switch
        {
            SubscriptionBillingPeriod.Annual => startUtc.AddYears(1),
            _ => startUtc.AddMonths(1)
        };

    /// <summary>
    /// Dia de vencimento aceito pelo lojista: 1 a 28, para existir em todos os meses.
    /// </summary>
    public const int MinPreferredDueDay = 1;
    public const int MaxPreferredDueDay = 28;

    /// <summary>
    /// Próxima ocorrência do dia preferencial a partir da data local de referência:
    /// o mesmo mês quando o dia ainda não passou, o mês seguinte caso contrário.
    /// Um vencimento no próprio dia continua valendo hoje.
    /// </summary>
    public static DateOnly CalculateDueDayLocalDate(DateOnly referenceLocalDate, int preferredDueDay)
    {
        var day = Math.Clamp(preferredDueDay, MinPreferredDueDay, MaxPreferredDueDay);
        var candidate = new DateOnly(referenceLocalDate.Year, referenceLocalDate.Month, day);
        return candidate < referenceLocalDate ? candidate.AddMonths(1) : candidate;
    }

    /// <summary>
    /// Desloca um vencimento UTC para o dia preferencial dentro do mesmo mês local de
    /// São Paulo. Usado na geração do próximo ciclo de uma assinatura.
    /// </summary>
    public static DateTime ApplyPreferredDueDay(DateTime referenceUtc, int preferredDueDay)
    {
        var localDate = SaoPauloCalendar.GetLocalDate(referenceUtc);
        var day = Math.Clamp(preferredDueDay, MinPreferredDueDay, MaxPreferredDueDay);
        return SaoPauloCalendar.StartOfDayUtc(new DateOnly(localDate.Year, localDate.Month, day));
    }
}
