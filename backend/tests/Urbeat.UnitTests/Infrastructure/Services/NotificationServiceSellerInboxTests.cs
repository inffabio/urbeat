using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// Central de notificações (sininho) do lojista: a lista une os pedidos (<c>Notifications</c>) e a
/// caixa de entrada de cobrança/comunicados (<c>SellerInboxItems</c>), o contador de não lidas soma
/// as duas fontes e a marcação de leitura alcança as duas tabelas.
/// </summary>
public sealed class NotificationServiceSellerInboxTests : IDisposable
{
    private readonly string _dbName = $"urbeat-seller-inbox-{Guid.NewGuid():N}";
    private readonly ApplicationDbContext _db;

    public NotificationServiceSellerInboxTests()
    {
        _db = CreateDbContext();
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task ListSellerNotificationsAsync_ShouldMergeOrderAndInboxSources_NewestFirst()
    {
        var sellerId = Guid.NewGuid();
        _db.Notifications.Add(NewOrderNotification(sellerId, Guid.NewGuid()));
        await _db.SaveChangesAsync();
        await Task.Delay(20);
        var billingItem = BillingInboxItem(sellerId, "billing:merge:d5");
        _db.SellerInboxItems.Add(billingItem);
        await _db.SaveChangesAsync();

        var result = await CreateSut().ListSellerNotificationsAsync(sellerId);

        result.Items.Should().HaveCount(2);
        result.Items.Select(x => x.Source).Should().Equal(SellerNotificationSource.Billing, SellerNotificationSource.Order);
        result.Items.Select(x => x.CreatedAtUtc).Should().BeInDescendingOrder();
        result.UnreadCount.Should().Be(2);

        var merged = result.Items.Single(x => x.Id == billingItem.Id);
        merged.LinkUrl.Should().Be("https://app.urbeat.test/app/mensalidade");
        merged.Title.Should().Be(billingItem.Title);
    }

    [Fact]
    public async Task ListSellerNotificationsAsync_ShouldReturnExactUnreadCount_AcrossBothSourcesBeyondThePage()
    {
        var sellerId = Guid.NewGuid();
        for (var index = 0; index < 55; index++)
        {
            _db.SellerInboxItems.Add(BillingInboxItem(sellerId, $"billing:page:{index}"));
        }

        _db.Notifications.Add(NewOrderNotification(sellerId, Guid.NewGuid()));
        await _db.SaveChangesAsync();

        var result = await CreateSut().ListSellerNotificationsAsync(sellerId);

        result.Items.Should().HaveCount(50);
        result.UnreadCount.Should().Be(56);
    }

    [Fact]
    public async Task ListSellerNotificationsAsync_ShouldNotLeakAnotherSellersItems()
    {
        var sellerId = Guid.NewGuid();
        var otherSellerId = Guid.NewGuid();
        _db.Notifications.Add(NewOrderNotification(sellerId, Guid.NewGuid()));
        _db.Notifications.Add(NewOrderNotification(otherSellerId, Guid.NewGuid()));
        _db.SellerInboxItems.Add(BillingInboxItem(sellerId, "billing:mine"));
        _db.SellerInboxItems.Add(BillingInboxItem(otherSellerId, "billing:theirs"));
        await _db.SaveChangesAsync();

        var result = await CreateSut().ListSellerNotificationsAsync(sellerId);

        result.Items.Should().HaveCount(2);
        result.Items.Should().OnlyContain(x => x.Source == SellerNotificationSource.Order
            || x.Source == SellerNotificationSource.Billing);
        result.UnreadCount.Should().Be(2);
    }

    [Fact]
    public async Task ListSellerNotificationsAsync_ShouldMapAnnouncementInboxItemsToTheirOwnSource()
    {
        var sellerId = Guid.NewGuid();
        var announcement = new SellerInboxItem
        {
            RecipientUserId = sellerId,
            Kind = SellerInboxItemKind.Announcement,
            Channel = NotificationChannel.InApp,
            Title = "Aviso da plataforma",
            Message = "Manutenção programada.",
            OccurrenceKey = "announcement:test"
        };
        _db.SellerInboxItems.Add(announcement);
        await _db.SaveChangesAsync();

        var result = await CreateSut().ListSellerNotificationsAsync(sellerId);

        var item = result.Items.Should().ContainSingle().Subject;
        item.Source.Should().Be(SellerNotificationSource.Announcement);
        item.OrderId.Should().BeNull();
        item.Type.Should().BeNull();
    }

    /// <summary>
    /// O canal <c>Email</c> grava a linha só como marca de idempotência do e-mail: ela não é um
    /// aviso do sininho e não pode aparecer nem somar no contador.
    /// </summary>
    [Fact]
    public async Task ListSellerNotificationsAsync_ShouldKeepEmailOnlyNoticesOutOfTheListAndCount()
    {
        var sellerId = Guid.NewGuid();
        _db.SellerInboxItems.Add(BillingInboxItem(sellerId, "billing:bell:d5"));
        var emailOnly = BillingInboxItem(sellerId, "billing:mail:d5");
        emailOnly.Channel = NotificationChannel.Email;
        _db.SellerInboxItems.Add(emailOnly);
        await _db.SaveChangesAsync();

        var result = await CreateSut().ListSellerNotificationsAsync(sellerId);

        result.Items.Should().ContainSingle()
            .Which.Id.Should().NotBe(emailOnly.Id);
        result.UnreadCount.Should().Be(1);
    }

    [Fact]
    public async Task MarkAllSellerNotificationsAsReadAsync_ShouldLeaveEmailOnlyNoticesUntouched()
    {
        var sellerId = Guid.NewGuid();
        _db.SellerInboxItems.Add(BillingInboxItem(sellerId, "billing:bell:all"));
        var emailOnly = BillingInboxItem(sellerId, "billing:mail:all");
        emailOnly.Channel = NotificationChannel.Email;
        _db.SellerInboxItems.Add(emailOnly);
        await _db.SaveChangesAsync();

        await CreateSut().MarkAllSellerNotificationsAsReadAsync(sellerId);

        (await _db.SellerInboxItems.SingleAsync(x => x.Id == emailOnly.Id)).IsRead.Should().BeFalse();
    }

    [Fact]
    public async Task MarkAsReadAsync_ShouldRefuseTheIdOfAnEmailOnlyNotice()
    {
        var sellerId = Guid.NewGuid();
        var emailOnly = BillingInboxItem(sellerId, "billing:mail:read");
        emailOnly.Channel = NotificationChannel.Email;
        _db.SellerInboxItems.Add(emailOnly);
        await _db.SaveChangesAsync();

        var marked = await CreateSut().MarkAsReadAsync(emailOnly.Id, sellerId);

        marked.Should().BeFalse();
    }

    [Fact]
    public async Task MarkAsReadAsync_ShouldMarkTheInboxItem_WhenTheIdBelongsToTheSellerInbox()
    {
        var sellerId = Guid.NewGuid();
        var item = BillingInboxItem(sellerId, "billing:read");
        _db.SellerInboxItems.Add(item);
        await _db.SaveChangesAsync();

        var marked = await CreateSut().MarkAsReadAsync(item.Id, sellerId);

        marked.Should().BeTrue();
        var stored = await _db.SellerInboxItems.SingleAsync(x => x.Id == item.Id);
        stored.IsRead.Should().BeTrue();
        stored.ReadAtUtc.Should().NotBeNull();
    }

    [Fact]
    public async Task MarkAsReadAsync_ShouldRefuseAnotherSellersInboxItem()
    {
        var item = BillingInboxItem(Guid.NewGuid(), "billing:foreign");
        _db.SellerInboxItems.Add(item);
        await _db.SaveChangesAsync();

        var marked = await CreateSut().MarkAsReadAsync(item.Id, Guid.NewGuid());

        marked.Should().BeFalse();
        (await _db.SellerInboxItems.SingleAsync(x => x.Id == item.Id)).IsRead.Should().BeFalse();
    }

    [Fact]
    public async Task MarkAsReadAsync_ShouldStillMarkOrderNotifications()
    {
        var sellerId = Guid.NewGuid();
        var notification = NewOrderNotification(sellerId, Guid.NewGuid());
        _db.Notifications.Add(notification);
        await _db.SaveChangesAsync();

        var marked = await CreateSut().MarkAsReadAsync(notification.Id, sellerId);

        marked.Should().BeTrue();
        (await _db.Notifications.SingleAsync(x => x.Id == notification.Id)).IsRead.Should().BeTrue();
    }

    [Fact]
    public async Task MarkAllSellerNotificationsAsReadAsync_ShouldClearUnreadInBothSources()
    {
        var sellerId = Guid.NewGuid();
        _db.Notifications.Add(NewOrderNotification(sellerId, Guid.NewGuid()));
        _db.SellerInboxItems.Add(BillingInboxItem(sellerId, "billing:all:1"));
        var alreadyRead = BillingInboxItem(sellerId, "billing:all:2");
        alreadyRead.MarkAsRead(DateTime.UtcNow.AddHours(-1));
        _db.SellerInboxItems.Add(alreadyRead);
        _db.SellerInboxItems.Add(BillingInboxItem(Guid.NewGuid(), "billing:all:foreign"));
        await _db.SaveChangesAsync();

        await CreateSut().MarkAllSellerNotificationsAsReadAsync(sellerId);

        var result = await CreateSut().ListSellerNotificationsAsync(sellerId);
        result.UnreadCount.Should().Be(0);
        result.Items.Should().OnlyContain(x => x.IsRead);
        (await _db.SellerInboxItems.CountAsync(x => !x.IsRead)).Should().Be(1);
        (await _db.SellerInboxItems.SingleAsync(x => x.IsRead && x.OccurrenceKey == "billing:all:1")).ReadAtUtc
            .Should().NotBeNull();
    }

    private NotificationService CreateSut() => new(_db);

    private ApplicationDbContext CreateDbContext() => new(
        new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(_dbName)
            .Options);

    private static Notification NewOrderNotification(Guid sellerId, Guid orderId) => new()
    {
        RecipientUserId = sellerId,
        OrderId = orderId,
        Type = NotificationType.NewOrder,
        Title = "Novo pedido recebido",
        Message = "Pedido #123",
        IsRead = false
    };

    private static SellerInboxItem BillingInboxItem(Guid sellerId, string occurrenceKey) => new()
    {
        RecipientUserId = sellerId,
        Kind = SellerInboxItemKind.Billing,
        Channel = NotificationChannel.Both,
        Title = "Sua fatura vence em 5 dias",
        Message = "Pague até sexta.",
        LinkUrl = "https://app.urbeat.test/app/mensalidade",
        OccurrenceKey = occurrenceKey,
        IsRead = false
    };
}
