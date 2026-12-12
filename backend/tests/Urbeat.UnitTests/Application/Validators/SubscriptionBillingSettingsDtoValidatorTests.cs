using FluentAssertions;
using Urbeat.Application.DTOs;
using Urbeat.Application.SystemParameters;
using Urbeat.Application.Validators;
using Urbeat.Domain.Entities;

namespace Urbeat.UnitTests.Application.Validators;

/// <summary>
/// A régua de cobrança roda em background e não pede confirmação a ninguém:
/// um dia de aviso fora de 1..365, uma tolerância acima do teto ou um canal
/// desconhecido travariam lembretes ou bloqueios por tempo indeterminado.
/// </summary>
public sealed class SubscriptionBillingSettingsDtoValidatorTests
{
    private readonly SubscriptionBillingSettingsDtoValidator _validator = new();

    [Fact]
    public void ShouldAccept_TheProductDefaults()
    {
        var result = _validator.Validate(Valid());

        result.IsValid.Should().BeTrue();
    }

    [Fact]
    public void ShouldReject_WhenWarningDaysIsEmpty()
    {
        var result = _validator.Validate(Valid() with { WarningDays = [] });

        result.IsValid.Should().BeFalse();
        result.Errors.Should().Contain(error => error.PropertyName == nameof(SubscriptionBillingSettingsDto.WarningDays));
    }

    [Fact]
    public void ShouldReject_WhenWarningDaysIsNull()
    {
        var result = _validator.Validate(Valid() with { WarningDays = null! });

        result.IsValid.Should().BeFalse();
        result.Errors.Should().Contain(error => error.PropertyName == nameof(SubscriptionBillingSettingsDto.WarningDays));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(366)]
    [InlineData(-1)]
    public void ShouldReject_WarningDaysOutsideTheAllowedRange(int day)
    {
        var result = _validator.Validate(Valid() with { WarningDays = [10, day] });

        result.IsValid.Should().BeFalse();
        result.Errors.Should().Contain(error => error.PropertyName == nameof(SubscriptionBillingSettingsDto.WarningDays));
    }

    [Fact]
    public void ShouldReject_DuplicatedWarningDays()
    {
        var result = _validator.Validate(Valid() with { WarningDays = [10, 5, 10] });

        result.IsValid.Should().BeFalse();
        result.Errors.Should().Contain(error => error.PropertyName == nameof(SubscriptionBillingSettingsDto.WarningDays));
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(SystemParameterCatalog.SubscriptionMaxGraceDays + 1)]
    public void ShouldReject_GraceDaysOutsideTheAllowedRange(int graceDays)
    {
        var result = _validator.Validate(Valid() with { GraceDays = graceDays });

        result.IsValid.Should().BeFalse();
        result.Errors.Should().Contain(error => error.PropertyName == nameof(SubscriptionBillingSettingsDto.GraceDays));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(99)]
    public void ShouldReject_AnUndefinedChannel(int channel)
    {
        var result = _validator.Validate(Valid() with { DefaultChannel = (NotificationChannel)channel });

        result.IsValid.Should().BeFalse();
        result.Errors.Should().Contain(error => error.PropertyName == nameof(SubscriptionBillingSettingsDto.DefaultChannel));
    }

    [Theory]
    [InlineData(NotificationChannel.InApp)]
    [InlineData(NotificationChannel.Email)]
    [InlineData(NotificationChannel.Both)]
    public void ShouldAccept_EveryDefinedChannel(NotificationChannel channel)
    {
        var result = _validator.Validate(Valid() with { DefaultChannel = channel });

        result.IsValid.Should().BeTrue();
    }

    private static SubscriptionBillingSettingsDto Valid() => new()
    {
        WarningDays = [10, 5, 2, 1],
        GraceDays = 5,
        DefaultChannel = NotificationChannel.Both
    };
}
