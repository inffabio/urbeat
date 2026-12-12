using FluentAssertions;
using Hangfire;
using Hangfire.Common;
using Hangfire.States;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Jobs;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// Comunicados do suporte: o administrador escolhe o público (todos os lojistas ou um
/// específico), o canal (sininho, e-mail ou ambos) e a mensagem. Cada entrega é idempotente
/// pela chave de ocorrência, o e-mail sai pela fila de comunicações e uma falha do canal ao
/// vivo nunca desfaz a entrega persistida.
/// </summary>
public sealed class PlatformAnnouncementServiceTests : IDisposable
{
    private readonly string _dbName = $"urbeat-platform-announcements-{Guid.NewGuid():N}";
    private readonly ApplicationDbContext _db;
    private readonly Mock<INotificationService> _notifications = new();
    private readonly RecordingBackgroundJobClient _jobs = new();

    public PlatformAnnouncementServiceTests()
    {
        _db = CreateDbContext();

        _notifications
            .Setup(x => x.PushSellerInboxItemAsync(
                It.IsAny<Guid>(),
                It.IsAny<SellerInboxItem>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task CreateAsync_ShouldCreateOneInboxItemPerSeller_WhenAudienceIsAllSellers()
    {
        var sellers = new[] { SeedSeller("Loja A"), SeedSeller("Loja B"), SeedSeller("Loja C") };

        var created = await CreateSut().CreateAsync(Guid.NewGuid(), BuildRequest(AnnouncementAudience.AllSellers));

        created.Should().NotBeNull();
        var items = await _db.SellerInboxItems.ToListAsync();
        items.Should().HaveCount(3);
        items.Select(x => x.RecipientUserId).Should().BeEquivalentTo(sellers);
        items.Should().OnlyContain(x =>
            x.Kind == SellerInboxItemKind.Announcement
            && x.AnnouncementId == created!.Id
            && x.Title == "Comunicado de manutenção"
            && x.Message == "O painel ficará indisponível das 22h às 23h."
            && !x.IsRead);
        items.Select(x => x.OccurrenceKey).Should().OnlyHaveUniqueItems();
        items.Should().OnlyContain(x => x.OccurrenceKey.StartsWith($"announcement:{created!.Id}:"));
    }

    [Fact]
    public async Task CreateAsync_ShouldReachOnlyTheTargetSeller_WhenAudienceIsSpecificSeller()
    {
        var target = SeedSeller("Loja Alvo");
        SeedSeller("Outra Loja");

        var created = await CreateSut().CreateAsync(
            Guid.NewGuid(),
            BuildRequest(AnnouncementAudience.SpecificSeller, target));

        created.Should().NotBeNull();
        var items = await _db.SellerInboxItems.ToListAsync();
        items.Should().ContainSingle();
        items[0].RecipientUserId.Should().Be(target);
    }

    [Fact]
    public async Task CreateAsync_ShouldReturnNullAndPersistNothing_WhenTargetSellerDoesNotExist()
    {
        SeedSeller("Loja Existente");

        var created = await CreateSut().CreateAsync(
            Guid.NewGuid(),
            BuildRequest(AnnouncementAudience.SpecificSeller, Guid.NewGuid()));

        created.Should().BeNull();
        (await _db.PlatformAnnouncements.CountAsync()).Should().Be(0);
        (await _db.SellerInboxItems.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task CreateAsync_ShouldPersistActorAudienceAndRecipientCount()
    {
        SeedSeller("Loja A");
        SeedSeller("Loja B");
        var actorId = Guid.NewGuid();

        var created = await CreateSut().CreateAsync(actorId, BuildRequest(AnnouncementAudience.AllSellers));

        var announcement = await _db.PlatformAnnouncements.SingleAsync();
        announcement.CreatedByUserId.Should().Be(actorId);
        announcement.Audience.Should().Be(AnnouncementAudience.AllSellers);
        announcement.Channel.Should().Be(NotificationChannel.Both);
        announcement.RecipientCount.Should().Be(2);
        created!.RecipientCount.Should().Be(2);
    }

    [Fact]
    public async Task CreateAsync_ShouldNotTouchTheInbox_WhenChannelIsEmail()
    {
        SeedSeller("Loja A");
        SeedSeller("Loja B");

        await CreateSut().CreateAsync(Guid.NewGuid(), BuildRequest(AnnouncementAudience.AllSellers, channel: NotificationChannel.Email));

        (await _db.SellerInboxItems.CountAsync()).Should().Be(0);
        EnqueuedEmailRecipientCount().Should().Be(2);
    }

    [Fact]
    public async Task CreateAsync_ShouldNotEnqueueEmail_WhenChannelIsInApp()
    {
        SeedSeller("Loja A");

        await CreateSut().CreateAsync(Guid.NewGuid(), BuildRequest(AnnouncementAudience.AllSellers, channel: NotificationChannel.InApp));

        _jobs.Enqueued.Should().BeEmpty();
        (await _db.SellerInboxItems.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task CreateAsync_ShouldUseBothChannels_WhenChannelIsBoth()
    {
        SeedSeller("Loja A");
        SeedSeller("Loja B");

        await CreateSut().CreateAsync(Guid.NewGuid(), BuildRequest(AnnouncementAudience.AllSellers, channel: NotificationChannel.Both));

        (await _db.SellerInboxItems.CountAsync()).Should().Be(2);
        EnqueuedEmailRecipientCount().Should().Be(2);
    }

    [Fact]
    public async Task CreateAsync_ShouldPushTheLiveItemForEachRecipient()
    {
        var sellers = new[] { SeedSeller("Loja A"), SeedSeller("Loja B") };

        await CreateSut().CreateAsync(Guid.NewGuid(), BuildRequest(AnnouncementAudience.AllSellers));

        foreach (var seller in sellers)
        {
            _notifications.Verify(x => x.PushSellerInboxItemAsync(
                seller,
                It.Is<SellerInboxItem>(item => item.Kind == SellerInboxItemKind.Announcement),
                It.IsAny<CancellationToken>()), Times.Once);
        }
    }

    [Fact]
    public async Task CreateAsync_ShouldKeepThePersistedItems_WhenTheLivePushFails()
    {
        SeedSeller("Loja A");
        _notifications
            .Setup(x => x.PushSellerInboxItemAsync(
                It.IsAny<Guid>(),
                It.IsAny<SellerInboxItem>(),
                It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("hub offline"));

        var created = await CreateSut().CreateAsync(Guid.NewGuid(), BuildRequest(AnnouncementAudience.AllSellers));

        created.Should().NotBeNull();
        (await _db.SellerInboxItems.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task DispatchAsync_ShouldNotDuplicateInboxItems_WhenCalledTwice()
    {
        SeedSeller("Loja A");
        SeedSeller("Loja B");
        var sut = CreateSut();
        var created = await sut.CreateAsync(Guid.NewGuid(), BuildRequest(AnnouncementAudience.AllSellers));

        var delivered = await sut.DispatchAsync(created!.Id);

        (await _db.SellerInboxItems.CountAsync()).Should().Be(2);
        delivered.Should().Be(2);
    }

    [Fact]
    public async Task ListAsync_ShouldReturnNewestFirst()
    {
        SeedSeller("Loja A");
        var sut = CreateSut();
        var first = await sut.CreateAsync(Guid.NewGuid(), BuildRequest(AnnouncementAudience.AllSellers));
        var second = await sut.CreateAsync(Guid.NewGuid(), BuildRequest(AnnouncementAudience.AllSellers));

        var listed = await sut.ListAsync();

        listed.Select(x => x.Id).Should().ContainInOrder(second!.Id, first!.Id);
    }

    private int EnqueuedEmailRecipientCount() => _jobs.Enqueued
        .Select(job => job.Type)
        .Count(type => type == typeof(SendPlatformAnnouncementEmailJob));

    private PlatformAnnouncementService CreateSut() => new(
        _db,
        _notifications.Object,
        new EfUnitOfWork(_db),
        _jobs,
        NullLogger<PlatformAnnouncementService>.Instance);

    private ApplicationDbContext CreateDbContext() => new(
        new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(_dbName)
            .Options);

    private Guid SeedSeller(string name)
    {
        var sellerUserId = Guid.NewGuid();
        _db.Stores.Add(new Store
        {
            OwnerUserId = sellerUserId,
            Name = name,
            Slug = $"loja-{sellerUserId:N}"
        });
        _db.SaveChanges();
        return sellerUserId;
    }

    private static CreatePlatformAnnouncementRequest BuildRequest(
        AnnouncementAudience audience,
        Guid? targetSellerUserId = null,
        NotificationChannel channel = NotificationChannel.Both) => new()
    {
        Title = "Comunicado de manutenção",
        Message = "O painel ficará indisponível das 22h às 23h.",
        Channel = channel,
        Audience = audience,
        TargetSellerUserId = targetSellerUserId
    };

    private sealed class RecordingBackgroundJobClient : IBackgroundJobClient
    {
        public List<Job> Enqueued { get; } = [];

        public string? Create(Job job, IState state)
        {
            Enqueued.Add(job);
            return Guid.NewGuid().ToString();
        }

        public bool ChangeState(string jobId, IState state, string? expectedState) => true;
    }
}
