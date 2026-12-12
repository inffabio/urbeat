using FluentValidation;
using Urbeat.Application.DTOs;
using Urbeat.Application.SystemParameters;

namespace Urbeat.Application.Validators;

/// <summary>
/// A régua de cobrança roda em background: um dia de aviso fora de 1..365, uma
/// tolerância acima do teto ou um canal desconhecido passariam a valer para
/// todos os lojistas sem ninguém perceber. O formulário administrativo só grava
/// valores que a régua consegue executar.
/// </summary>
public sealed class SubscriptionBillingSettingsDtoValidator : AbstractValidator<SubscriptionBillingSettingsDto>
{
    public const int MinimumWarningDay = 1;
    public const int MaximumWarningDay = 365;

    public SubscriptionBillingSettingsDtoValidator()
    {
        RuleFor(x => x.WarningDays)
            .Cascade(CascadeMode.Stop)
            .NotEmpty()
                .WithMessage("Informe ao menos um dia de aviso.")
            .Must(days => days.All(day => day is >= MinimumWarningDay and <= MaximumWarningDay))
                .WithMessage($"Os dias de aviso devem estar entre {MinimumWarningDay} e {MaximumWarningDay}.")
            .Must(days => days.Distinct().Count() == days.Count)
                .WithMessage("Informe dias de aviso distintos.");

        RuleFor(x => x.GraceDays)
            .InclusiveBetween(0, SystemParameterCatalog.SubscriptionMaxGraceDays)
            .WithMessage($"A tolerância deve estar entre 0 e {SystemParameterCatalog.SubscriptionMaxGraceDays} dias.");

        RuleFor(x => x.DefaultChannel)
            .IsInEnum()
            .WithMessage("Canal inválido. Use InApp, Email ou Both.");
    }
}
