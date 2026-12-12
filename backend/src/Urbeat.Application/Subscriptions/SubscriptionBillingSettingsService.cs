using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.SystemParameters;
using Urbeat.Domain.Entities;

namespace Urbeat.Application.Subscriptions;

/// <summary>
/// Leitura e gravação dos parâmetros globais da régua de cobrança, como um
/// bloco único para a tela de Planos.
/// </summary>
public interface ISubscriptionBillingSettingsService
{
    Task<SubscriptionBillingSettingsDto> GetAsync(CancellationToken cancellationToken = default);

    Task<SubscriptionBillingSettingsDto> UpdateAsync(
        SubscriptionBillingSettingsDto settings,
        CancellationToken cancellationToken = default);
}

/// <summary>
/// Grava as três chaves com o mesmo tipo e grupo do seeder, para que o catálogo
/// continue reconhecendo-as, e recarrega o cache uma única vez depois de escrever
/// tudo — a régua enxerga a mudança na próxima leitura, em qualquer nó.
/// </summary>
public sealed class SubscriptionBillingSettingsService(
    ISystemParameterService parameters,
    ISubscriptionBillingSettingsProvider provider) : ISubscriptionBillingSettingsService
{
    public const string Group = "Business";

    public async Task<SubscriptionBillingSettingsDto> GetAsync(CancellationToken cancellationToken = default)
    {
        var settings = await provider.GetAsync(cancellationToken);
        return ToDto(settings);
    }

    public async Task<SubscriptionBillingSettingsDto> UpdateAsync(
        SubscriptionBillingSettingsDto settings,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(settings);

        // A validação do formulário é a porta de entrada; aqui os valores são
        // normalizados para que nenhum chamador consiga gravar uma régua inexecutável.
        var warningDays = NormalizeWarningDays(settings.WarningDays);
        var graceDays = Math.Clamp(settings.GraceDays, 0, SystemParameterCatalog.SubscriptionMaxGraceDays);
        var channel = Enum.IsDefined(settings.DefaultChannel)
            ? settings.DefaultChannel
            : SubscriptionBillingSettings.Default.DefaultChannel;

        await parameters.SetValueAsync(
            SystemParameterCatalog.SubscriptionWarningDaysKey,
            string.Join(",", warningDays),
            SystemParameterType.String.ToString(),
            Group,
            "Dias antes do vencimento em que o lojista é avisado",
            cancellationToken);

        await parameters.SetValueAsync(
            SystemParameterCatalog.SubscriptionGraceDaysKey,
            graceDays.ToString(System.Globalization.CultureInfo.InvariantCulture),
            SystemParameterType.Int32.ToString(),
            Group,
            "Dias de tolerância após o vencimento antes do bloqueio",
            cancellationToken);

        await parameters.SetValueAsync(
            SystemParameterCatalog.SubscriptionDefaultChannelKey,
            channel.ToString(),
            SystemParameterType.String.ToString(),
            Group,
            "Canal padrão dos avisos de cobrança (InApp, Email ou Both)",
            cancellationToken);

        await parameters.ReloadAllAsync(cancellationToken);

        return new SubscriptionBillingSettingsDto
        {
            WarningDays = warningDays,
            GraceDays = graceDays,
            DefaultChannel = channel
        };
    }

    private static IReadOnlyList<int> NormalizeWarningDays(IReadOnlyList<int>? warningDays)
    {
        var days = (warningDays ?? [])
            .Where(day => day is >= 1 and <= 365)
            .Distinct()
            .OrderByDescending(day => day)
            .ToArray();

        return days.Length == 0 ? SubscriptionBillingSettings.Default.WarningDays : days;
    }

    private static SubscriptionBillingSettingsDto ToDto(SubscriptionBillingSettings settings) => new()
    {
        WarningDays = settings.WarningDays,
        GraceDays = settings.GraceDays,
        DefaultChannel = settings.DefaultChannel
    };
}
