using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Printing;

namespace Urbeat.UnitTests.Infrastructure.Services;

public sealed class PrintAgentWatchServiceTests : IDisposable
{
    private readonly ApplicationDbContext _db;
    private readonly Mock<INotificationService> _notificationService = new();
    private readonly MutableTimeProvider _time = new(DateTimeOffset.UtcNow);

    public PrintAgentWatchServiceTests()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-print-agent-watch-{Guid.NewGuid()}")
            .Options;
        _db = new ApplicationDbContext(options);

        _notificationService
            .Setup(x => x.PushSellerNotificationAsync(
                It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    private PrintAgentWatchService CreateSut() =>
        new(_db, _notificationService.Object, _time);

    [Fact]
    public async Task DoesNotAlertWhileThePhoneIsPolling()
    {
        await SeedAsync(lastSeenAtUtc: _time.GetUtcNow().UtcDateTime.AddMinutes(-1));

        var alerted = await CreateSut().AlertOfflineAgentsAsync();

        alerted.Should().Be(0);
        (await _db.Notifications.CountAsync()).Should().Be(0);
        _notificationService.Verify(
            x => x.PushSellerNotificationAsync(
                It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task DoesNotAlertInsideTheGracePeriod()
    {
        // A restart or a Wi-Fi rejoin looks like silence for a few minutes; alerting there would
        // train the seller to ignore the warning.
        await SeedAsync(lastSeenAtUtc: _time.GetUtcNow().UtcDateTime.AddMinutes(-9));

        var alerted = await CreateSut().AlertOfflineAgentsAsync();

        alerted.Should().Be(0);
        (await _db.Notifications.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task AlertsOnceWhenThePhoneStaysSilentBeyondTheGrace()
    {
        var (store, _) = await SeedAsync(
            lastSeenAtUtc: _time.GetUtcNow().UtcDateTime.AddMinutes(-30),
            deviceName: "Celular da cozinha");

        var alerted = await CreateSut().AlertOfflineAgentsAsync();

        alerted.Should().Be(1);
        var notification = await _db.Notifications.SingleAsync();
        notification.RecipientUserId.Should().Be(store.OwnerUserId);
        notification.Type.Should().Be(NotificationType.PrintAgentOffline);
        notification.IsRead.Should().BeFalse();
        notification.Title.Should().Be("Impressão automática parou");
        notification.Message.Should().Contain("Celular da cozinha");

        _notificationService.Verify(
            x => x.PushSellerNotificationAsync(
                store.OwnerUserId,
                It.Is<Notification>(n => n.Type == NotificationType.PrintAgentOffline),
                It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task DoesNotRepeatTheAlertWhileTheOutageContinues()
    {
        await SeedAsync(lastSeenAtUtc: _time.GetUtcNow().UtcDateTime.AddMinutes(-30));

        await CreateSut().AlertOfflineAgentsAsync();
        var secondRun = await CreateSut().AlertOfflineAgentsAsync();

        secondRun.Should().Be(0);
        (await _db.Notifications.CountAsync()).Should().Be(1);

        _notificationService.Verify(
            x => x.PushSellerNotificationAsync(
                It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task AlertsAgainAfterThePhoneReconnectsAndDiesAgain()
    {
        var firstContactUtc = _time.GetUtcNow().UtcDateTime.AddMinutes(-30);
        await SeedAsync(lastSeenAtUtc: firstContactUtc);
        await CreateSut().AlertOfflineAgentsAsync();

        // The phone comes back five minutes from now, later than the alert just written, which
        // closes the episode.
        var reconnectAtUtc = _time.GetUtcNow().UtcDateTime.AddMinutes(5);
        var device = await _db.PrintAgentDevices.SingleAsync();
        device.LastSeenAtUtc = reconnectAtUtc;
        await _db.SaveChangesAsync();

        _time.Now = new DateTimeOffset(reconnectAtUtc);
        var whileOnline = await CreateSut().AlertOfflineAgentsAsync();
        whileOnline.Should().Be(0);

        // A second death, later than the reconnect: a new episode deserves a new alert.
        _time.Now = new DateTimeOffset(reconnectAtUtc.AddMinutes(35));

        var secondDeath = await CreateSut().AlertOfflineAgentsAsync();

        secondDeath.Should().Be(1);
        (await _db.Notifications.CountAsync(x => x.Type == NotificationType.PrintAgentOffline)).Should().Be(2);
    }

    [Fact]
    public async Task IgnoresAStoreThatPrintsFromTheBrowser()
    {
        await SeedAsync(
            lastSeenAtUtc: _time.GetUtcNow().UtcDateTime.AddMinutes(-30),
            deliveryMode: "browser");

        var alerted = await CreateSut().AlertOfflineAgentsAsync();

        alerted.Should().Be(0);
        (await _db.Notifications.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task IgnoresAStoreWithAutomaticPrintingOff()
    {
        await SeedAsync(
            lastSeenAtUtc: _time.GetUtcNow().UtcDateTime.AddMinutes(-30),
            autoPrint: false);

        var alerted = await CreateSut().AlertOfflineAgentsAsync();

        alerted.Should().Be(0);
        (await _db.Notifications.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task IgnoresARevokedDevice()
    {
        var (_, device) = await SeedAsync(lastSeenAtUtc: _time.GetUtcNow().UtcDateTime.AddMinutes(-30));
        device.RevokedAtUtc = _time.GetUtcNow().UtcDateTime.AddMinutes(-20);
        await _db.SaveChangesAsync();

        var alerted = await CreateSut().AlertOfflineAgentsAsync();

        alerted.Should().Be(0);
        (await _db.Notifications.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task IgnoresADeviceThatNeverCheckedIn()
    {
        // No contact means no episode boundary: the row may be a half-finished pairing, and an
        // alert every ten minutes would be noise until the seller unpairs it.
        await SeedAsync(lastSeenAtUtc: null);

        var alerted = await CreateSut().AlertOfflineAgentsAsync();

        alerted.Should().Be(0);
        (await _db.Notifications.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task IgnoresADeviceWhoseStoreHasNoOwner()
    {
        await SeedAsync(
            lastSeenAtUtc: _time.GetUtcNow().UtcDateTime.AddMinutes(-30),
            withStoreOwner: false);

        var alerted = await CreateSut().AlertOfflineAgentsAsync();

        alerted.Should().Be(0);
        (await _db.Notifications.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task KeepsTheAlertOffAnOrderSoTheDashboardDoesNotOpenTheWrongTicket()
    {
        await SeedAsync(lastSeenAtUtc: _time.GetUtcNow().UtcDateTime.AddMinutes(-30));

        await CreateSut().AlertOfflineAgentsAsync();

        (await _db.Notifications.SingleAsync()).OrderId.Should().Be(Guid.Empty);
    }

    [Fact]
    public async Task WritesTheLastContactInSaoPauloTime()
    {
        var lastSeenAtUtc = new DateTime(2026, 8, 18, 15, 30, 0, DateTimeKind.Utc);
        _time.Now = new DateTimeOffset(lastSeenAtUtc.AddHours(1));
        await SeedAsync(lastSeenAtUtc: lastSeenAtUtc, deviceName: "Tablet do balcão");

        await CreateSut().AlertOfflineAgentsAsync();

        var message = (await _db.Notifications.SingleAsync()).Message;
        message.Should().Be(
            "O celular \"Tablet do balcão\" parou de responder (sem contato desde 18/08 às 12:30). " +
            "Os pedidos aceitos não estão saindo no papel. Confira o aparelho na tela de impressão.");
    }

    [Fact]
    public async Task KeepsTheAlertWhenTheLivePushFails()
    {
        _notificationService
            .Setup(x => x.PushSellerNotificationAsync(
                It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("hub offline"));
        await SeedAsync(lastSeenAtUtc: _time.GetUtcNow().UtcDateTime.AddMinutes(-30));

        var act = () => CreateSut().AlertOfflineAgentsAsync();

        await act.Should().ThrowAsync<InvalidOperationException>();
        // The durable row is committed before the push: the seller still sees the alert later.
        (await _db.Notifications.CountAsync(x => x.Type == NotificationType.PrintAgentOffline)).Should().Be(1);
    }

    private async Task<(Store Store, PrintAgentDevice Device)> SeedAsync(
        DateTime? lastSeenAtUtc,
        string deviceName = "Celular da cozinha",
        string deliveryMode = "server-agent",
        bool autoPrint = true,
        bool withStoreOwner = true)
    {
        var store = new Store
        {
            OwnerUserId = withStoreOwner ? Guid.NewGuid() : Guid.Empty,
            Name = "Loja de teste",
            Slug = $"loja-teste-{Guid.NewGuid():N}",
            PhoneNumber = "11999999999",
        };
        _db.Stores.Add(store);

        _db.StorePrinterConfigs.Add(new StorePrinterConfig
        {
            StoreId = store.Id,
            PrinterName = "Impressora do balcão",
            ConnectionType = "android-bluetooth",
            DeliveryMode = deliveryMode,
            AutoPrint = autoPrint,
        });

        var device = new PrintAgentDevice
        {
            StoreId = store.Id,
            Name = deviceName,
            TokenHash = "hash",
            Platform = "android",
            LastSeenAtUtc = lastSeenAtUtc,
        };
        _db.PrintAgentDevices.Add(device);

        await _db.SaveChangesAsync();
        return (store, device);
    }

    private sealed class MutableTimeProvider : TimeProvider
    {
        public MutableTimeProvider(DateTimeOffset now)
        {
            Now = now;
        }

        public DateTimeOffset Now { get; set; }

        public override DateTimeOffset GetUtcNow() => Now;
    }
}
