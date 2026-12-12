using System.Text.Json;
using FluentAssertions;
using Moq;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Subscriptions;
using Urbeat.Application.SystemParameters;
using Urbeat.Domain.Entities;

namespace Urbeat.UnitTests.Application.Subscriptions;

/// <summary>
/// Leitura e gravação dos parâmetros globais de cobrança usados pelo cartão
/// "Parâmetros de Cobrança e Tolerância" da tela de Planos. A gravação usa os
/// mesmos tipos e grupo do seeder para que o catálogo continue reconhecendo as
/// três chaves e a régua enxergue o valor imediatamente.
/// </summary>
public sealed class SubscriptionBillingSettingsServiceTests
{
    private readonly Mock<ISystemParameterService> _parameters = new();

    [Fact]
    public async Task GetAsync_ShouldReturnTheStoredSettings()
    {
        ConfigureStoredValues("10,5,2,1", "7", "Email");

        var settings = await CreateSut().GetAsync();

        settings.WarningDays.Should().Equal(10, 5, 2, 1);
        settings.GraceDays.Should().Be(7);
        settings.DefaultChannel.Should().Be(NotificationChannel.Email);
    }

    [Fact]
    public async Task GetAsync_ShouldFallBackToTheProductDefaults_WhenNothingIsConfigured()
    {
        ConfigureStoredValues(null, null, null);

        var settings = await CreateSut().GetAsync();

        settings.WarningDays.Should().Equal(10, 5, 2, 1);
        settings.GraceDays.Should().Be(5);
        settings.DefaultChannel.Should().Be(NotificationChannel.Both);
    }

    [Fact]
    public async Task UpdateAsync_ShouldPersistTheThreeParametersWithTheCatalogMetadata()
    {
        ConfigureStoredValues(null, null, null);
        var writes = CaptureWrites();

        await CreateSut().UpdateAsync(new SubscriptionBillingSettingsDto
        {
            WarningDays = [10, 5, 2, 1],
            GraceDays = 5,
            DefaultChannel = NotificationChannel.Both
        });

        writes.Should().Equal(
            (SystemParameterCatalog.SubscriptionWarningDaysKey, "10,5,2,1", "String", "Business"),
            (SystemParameterCatalog.SubscriptionGraceDaysKey, "5", "Int32", "Business"),
            (SystemParameterCatalog.SubscriptionDefaultChannelKey, "Both", "String", "Business"));
    }

    [Fact]
    public async Task UpdateAsync_ShouldNormalizeTheWarningDaysToADescendingDistinctCsv()
    {
        ConfigureStoredValues(null, null, null);
        var writes = CaptureWrites();

        await CreateSut().UpdateAsync(new SubscriptionBillingSettingsDto
        {
            WarningDays = [2, 10, 5, 10],
            GraceDays = 3,
            DefaultChannel = NotificationChannel.InApp
        });

        writes.Single(x => x.Key == SystemParameterCatalog.SubscriptionWarningDaysKey)
            .Value.Should().Be("10,5,2");
    }

    [Fact]
    public async Task UpdateAsync_ShouldReloadTheCacheOnceAfterWritingAllParameters()
    {
        ConfigureStoredValues(null, null, null);
        CaptureWrites();

        await CreateSut().UpdateAsync(new SubscriptionBillingSettingsDto
        {
            WarningDays = [10, 5, 2, 1],
            GraceDays = 5,
            DefaultChannel = NotificationChannel.Both
        });

        _parameters.Verify(x => x.ReloadAllAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task UpdateAsync_ShouldReturnTheCanonicalSettingsThatWereWritten()
    {
        ConfigureStoredValues(null, null, null);
        CaptureWrites();

        var saved = await CreateSut().UpdateAsync(new SubscriptionBillingSettingsDto
        {
            WarningDays = [1, 10, 2],
            GraceDays = 4,
            DefaultChannel = NotificationChannel.Email
        });

        saved.WarningDays.Should().Equal(10, 2, 1);
        saved.GraceDays.Should().Be(4);
        saved.DefaultChannel.Should().Be(NotificationChannel.Email);
    }

    [Fact]
    public void SettingsDto_ShouldSerializeTheChannelAsItsName()
    {
        var json = JsonSerializer.Serialize(new SubscriptionBillingSettingsDto
        {
            WarningDays = [10, 5, 2, 1],
            GraceDays = 5,
            DefaultChannel = NotificationChannel.Email
        });

        json.Should().Contain("\"Email\"");
    }

    private List<(string Key, string Value, string? Type, string? Group)> CaptureWrites()
    {
        var writes = new List<(string Key, string Value, string? Type, string? Group)>();
        _parameters
            .Setup(x => x.SetValueAsync(
                It.IsAny<string>(),
                It.IsAny<string>(),
                It.IsAny<string?>(),
                It.IsAny<string?>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .Callback<string, string, string?, string?, string?, CancellationToken>(
                (key, value, type, group, _, _) => writes.Add((key, value, type, group)))
            .Returns(Task.CompletedTask);
        return writes;
    }

    private void ConfigureStoredValues(string? warningDays, string? graceDays, string? channel)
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

    private SubscriptionBillingSettingsService CreateSut() => new(
        _parameters.Object,
        new SubscriptionBillingSettingsProvider(_parameters.Object));
}
