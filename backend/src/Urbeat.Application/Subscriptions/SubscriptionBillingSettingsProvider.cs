using Urbeat.Application.Interfaces;
using Urbeat.Application.SystemParameters;
using Urbeat.Domain.Entities;

namespace Urbeat.Application.Subscriptions;

/// <summary>
/// Parâmetros globais que governam a régua de cobrança: em quais dias antes do vencimento
/// o lojista é avisado, quantos dias de tolerância existem após o vencimento e por qual
/// canal o aviso sai.
/// </summary>
public sealed record SubscriptionBillingSettings(
    IReadOnlyList<int> WarningDays,
    int GraceDays,
    NotificationChannel DefaultChannel)
{
    /// <summary>Padrão de produto usado quando a parametrização não entrega valor utilizável.</summary>
    public static SubscriptionBillingSettings Default { get; } = new(
        [10, 5, 2, 1],
        5,
        NotificationChannel.Both);
}

public interface ISubscriptionBillingSettingsProvider
{
    Task<SubscriptionBillingSettings> GetAsync(CancellationToken cancellationToken = default);
}

/// <summary>
/// Leitura tolerante dos parâmetros: a régua roda em background e não pode falhar por causa
/// de uma linha ausente ou corrompida no banco. Cada valor inválido cai no padrão de produto.
/// </summary>
public sealed class SubscriptionBillingSettingsProvider(ISystemParameterService parameters)
    : ISubscriptionBillingSettingsProvider
{
    public const int MinimumWarningDay = 1;
    public const int MaximumWarningDay = 365;
    public const int DefaultGraceDays = 5;

    public async Task<SubscriptionBillingSettings> GetAsync(CancellationToken cancellationToken = default)
    {
        var warningDays = await parameters
            .GetValueAsync(SystemParameterCatalog.SubscriptionWarningDaysKey, cancellationToken);
        var graceDays = await parameters
            .GetValueAsync(SystemParameterCatalog.SubscriptionGraceDaysKey, cancellationToken);
        var channel = await parameters
            .GetValueAsync(SystemParameterCatalog.SubscriptionDefaultChannelKey, cancellationToken);

        return new SubscriptionBillingSettings(
            ParseWarningDays(warningDays),
            ParseGraceDays(graceDays),
            ParseChannel(channel));
    }

    /// <summary>
    /// Converte "10,5,2,1" na lista decrescente e sem repetições que a régua percorre.
    /// Dias fora de 1..365 são descartados; sem nenhum dia válido, usa o padrão.
    /// </summary>
    public static IReadOnlyList<int> ParseWarningDays(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return SubscriptionBillingSettings.Default.WarningDays;
        }

        var days = raw
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(part => int.TryParse(part, out var day) ? day : (int?)null)
            .Where(day => day is >= MinimumWarningDay and <= MaximumWarningDay)
            .Select(day => day!.Value)
            .Distinct()
            .OrderByDescending(day => day)
            .ToArray();

        return days.Length == 0 ? SubscriptionBillingSettings.Default.WarningDays : days;
    }

    /// <summary>Tolerância após o vencimento, limitada a <see cref="SystemParameterCatalog.SubscriptionMaxGraceDays"/>.</summary>
    public static int ParseGraceDays(string? raw)
    {
        if (!int.TryParse(raw, out var days) || days < 0)
        {
            return DefaultGraceDays;
        }

        return Math.Min(days, SystemParameterCatalog.SubscriptionMaxGraceDays);
    }

    public static NotificationChannel ParseChannel(string? raw)
    {
        return Enum.TryParse<NotificationChannel>(raw, ignoreCase: true, out var channel)
            && Enum.IsDefined(channel)
                ? channel
                : NotificationChannel.Both;
    }
}
