using FluentAssertions;
using Moq;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Subscriptions;
using Urbeat.Application.SystemParameters;
using Urbeat.Domain.Entities;

namespace Urbeat.UnitTests.Application.Subscriptions;

/// <summary>
/// Leitor único dos parâmetros globais de cobrança. A régua inteira depende destes números:
/// um valor ausente ou corrompido no banco não pode impedir o job de rodar, então cada
/// leitura cai no padrão de produto quando a fonte não entrega algo utilizável.
/// </summary>
public sealed class SubscriptionBillingSettingsProviderTests
{
    private readonly Mock<ISystemParameterService> _parameters = new();

    [Fact]
    public async Task GetAsync_ShouldFallBackToTheProductDefaults_WhenNothingIsConfigured()
    {
        Configure(null, null, null);

        var settings = await CreateSut().GetAsync();

        settings.WarningDays.Should().Equal(10, 5, 2, 1);
        settings.GraceDays.Should().Be(5);
        settings.DefaultChannel.Should().Be(NotificationChannel.Both);
    }

    [Fact]
    public async Task GetAsync_ShouldParseTheWarningDaysCsvInDescendingOrder()
    {
        Configure(" 5, 10 ,2", "5", "Both");

        var settings = await CreateSut().GetAsync();

        settings.WarningDays.Should().Equal(10, 5, 2);
    }

    [Fact]
    public async Task GetAsync_ShouldDropDuplicatesAndOutOfRangeWarningDays()
    {
        Configure("10,10,0,400,5,1", "5", "Both");

        var settings = await CreateSut().GetAsync();

        settings.WarningDays.Should().Equal(10, 5, 1);
    }

    [Theory]
    [InlineData("abc")]
    [InlineData("0,400")]
    [InlineData(", ,")]
    public async Task GetAsync_ShouldFallBackToTheDefaultWarningDays_WhenTheCsvHasNoUsableValue(string raw)
    {
        Configure(raw, "5", "Both");

        var settings = await CreateSut().GetAsync();

        settings.WarningDays.Should().Equal(10, 5, 2, 1);
    }

    [Fact]
    public async Task GetAsync_ShouldClampGraceDaysToTheAllowedRange()
    {
        Configure("10,5,2,1", "99", "Email");

        var settings = await CreateSut().GetAsync();

        settings.GraceDays.Should().Be(30);
    }

    [Fact]
    public async Task GetAsync_ShouldFallBackToTheDefaultGraceDays_WhenTheValueIsNotAnInteger()
    {
        Configure("10,5,2,1", "cinco", "Email");

        var settings = await CreateSut().GetAsync();

        settings.GraceDays.Should().Be(5);
    }

    [Theory]
    [InlineData("email", NotificationChannel.Email)]
    [InlineData("BOTH", NotificationChannel.Both)]
    [InlineData("InApp", NotificationChannel.InApp)]
    public async Task GetAsync_ShouldParseTheDefaultChannelCaseInsensitively(string raw, NotificationChannel expected)
    {
        Configure("10,5,2,1", "5", raw);

        var settings = await CreateSut().GetAsync();

        settings.DefaultChannel.Should().Be(expected);
    }

    [Fact]
    public async Task GetAsync_ShouldFallBackToBoth_WhenTheChannelIsUnknown()
    {
        Configure("10,5,2,1", "5", "Sms");

        var settings = await CreateSut().GetAsync();

        settings.DefaultChannel.Should().Be(NotificationChannel.Both);
    }

    private void Configure(string? warningDays, string? graceDays, string? channel)
    {
        _parameters
            .Setup(x => x.GetValueAsync(SystemParameterCatalog.SubscriptionWarningDaysKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(warningDays!);
        _parameters
            .Setup(x => x.GetValueAsync(SystemParameterCatalog.SubscriptionGraceDaysKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(graceDays!);
        _parameters
            .Setup(x => x.GetValueAsync(SystemParameterCatalog.SubscriptionDefaultChannelKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(channel!);
    }

    private SubscriptionBillingSettingsProvider CreateSut() => new(_parameters.Object);
}
