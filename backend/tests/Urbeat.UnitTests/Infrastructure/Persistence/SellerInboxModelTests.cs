using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.UnitTests.Infrastructure.Persistence;

/// <summary>
/// O feed do sininho e os comunicados vivem em entidades próprias. O índice único de
/// <see cref="Notification"/> continua restrito a um alerta por pedido/tipo e não é o mecanismo
/// de idempotência da régua de cobrança.
/// </summary>
public sealed class SellerInboxModelTests
{
    private static ApplicationDbContext CreateDbContext() => new(
        new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-seller-inbox-{Guid.NewGuid():N}")
            .Options);

    [Fact]
    public void SellerInboxItem_ShouldHaveUniqueOccurrenceKey()
    {
        using var db = CreateDbContext();

        var entityType = db.Model.FindEntityType(typeof(SellerInboxItem));
        entityType.Should().NotBeNull();

        var index = entityType!.GetIndexes().SingleOrDefault(x =>
            x.Properties.Select(property => property.Name).SequenceEqual(new[]
            {
                nameof(SellerInboxItem.OccurrenceKey)
            }));

        index.Should().NotBeNull();
        index!.IsUnique.Should().BeTrue(
            "o marco da régua e a entrega de um comunicado precisam ser idempotentes por chave");
    }

    [Fact]
    public void SellerInboxItem_ShouldIndexRecipientAndReadFlag()
    {
        using var db = CreateDbContext();

        var entityType = db.Model.FindEntityType(typeof(SellerInboxItem))!;

        entityType.GetIndexes().Should().Contain(x =>
            x.Properties.Select(property => property.Name).SequenceEqual(new[]
            {
                nameof(SellerInboxItem.RecipientUserId),
                nameof(SellerInboxItem.IsRead)
            }));

        entityType.GetIndexes().Should().Contain(x =>
            x.Properties.Select(property => property.Name).SequenceEqual(new[]
            {
                nameof(SellerInboxItem.RecipientUserId),
                nameof(SellerInboxItem.CreatedAtUtc)
            }));
    }

    [Fact]
    public void SellerInboxItem_ShouldCapTextColumns()
    {
        using var db = CreateDbContext();

        var entityType = db.Model.FindEntityType(typeof(SellerInboxItem))!;

        entityType.FindProperty(nameof(SellerInboxItem.Title))!.GetMaxLength().Should().Be(120);
        entityType.FindProperty(nameof(SellerInboxItem.Message))!.GetMaxLength().Should().Be(2000);
        entityType.FindProperty(nameof(SellerInboxItem.LinkUrl))!.GetMaxLength().Should().Be(300);
        entityType.FindProperty(nameof(SellerInboxItem.OccurrenceKey))!.GetMaxLength().Should().Be(200);
    }

    [Fact]
    public void PlatformAnnouncement_ShouldRecordAudienceAndTarget()
    {
        using var db = CreateDbContext();

        var entityType = db.Model.FindEntityType(typeof(PlatformAnnouncement));
        entityType.Should().NotBeNull();

        entityType!.FindProperty(nameof(PlatformAnnouncement.Title))!.GetMaxLength().Should().Be(120);
        entityType.FindProperty(nameof(PlatformAnnouncement.Message))!.GetMaxLength().Should().Be(2000);
        var targetProperty = entityType.FindProperty(nameof(PlatformAnnouncement.TargetSellerUserId));
        targetProperty.Should().NotBeNull();
        targetProperty!.IsNullable.Should().BeTrue(
            "o comunicado pode ser um broadcast, sem destinatário único");

        entityType.GetIndexes().Should().Contain(x =>
            x.Properties.Select(property => property.Name).SequenceEqual(new[]
            {
                nameof(PlatformAnnouncement.TargetSellerUserId)
            }));
    }

    [Fact]
    public void SellerSubscription_ShouldExposePreferredDueDay()
    {
        using var db = CreateDbContext();

        var property = db.Model.FindEntityType(typeof(SellerSubscription))!
            .FindProperty(nameof(SellerSubscription.PreferredDueDay));

        property.Should().NotBeNull();
        property!.IsNullable.Should().BeTrue("sem escolha do lojista o vencimento segue o ciclo atual");
        property.ClrType.Should().Be(typeof(int?));
    }

    /// <summary>
    /// Regressão: a nova caixa de entrada não pode reaproveitar o índice de Notification. Ele
    /// continua limitando um alerta por (destinatário, pedido, tipo), exceto PrintAgentOffline.
    /// </summary>
    [Fact]
    public void Notification_DedupeIndex_ShouldRemainUntouched()
    {
        using var db = CreateDbContext();

        var entityType = db.Model.FindEntityType(typeof(Notification))!;
        var index = entityType.GetIndexes().Single(x =>
            x.GetDatabaseName() == "IX_Notifications_RecipientUserId_OrderId_Type");

        index.IsUnique.Should().BeTrue();
        index.Properties.Select(property => property.Name).Should().Equal(
            nameof(Notification.RecipientUserId),
            nameof(Notification.OrderId),
            nameof(Notification.Type));
    }
}
