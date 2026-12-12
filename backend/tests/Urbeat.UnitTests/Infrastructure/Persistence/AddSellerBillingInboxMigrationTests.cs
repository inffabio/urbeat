using FluentAssertions;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Urbeat.Infrastructure.Persistence.Migrations;

namespace Urbeat.UnitTests.Infrastructure.Persistence;

/// <summary>
/// A migração cria a caixa de entrada do lojista, as campanhas de comunicado e o dia de
/// vencimento preferencial, sem tocar em Notifications nem no índice único existente.
/// </summary>
public sealed class AddSellerBillingInboxMigrationTests
{
    private readonly AddSellerBillingInboxAndDueDay _migration = new();

    [Fact]
    public void Up_ShouldCreateSellerInboxItemsTable_WithIdempotencyColumns()
    {
        var table = _migration.UpOperations
            .OfType<CreateTableOperation>()
            .Single(x => x.Name == "SellerInboxItems");

        table.Columns.Select(x => x.Name).Should().BeEquivalentTo(new[]
        {
            "Id",
            "RecipientUserId",
            "StoreId",
            "Kind",
            "Channel",
            "Title",
            "Message",
            "LinkUrl",
            "AnnouncementId",
            "OccurrenceKey",
            "IsRead",
            "ReadAtUtc",
            "EmailSentAtUtc",
            "CreatedAtUtc",
            "UpdatedAtUtc"
        });
    }

    [Fact]
    public void Up_ShouldCreatePlatformAnnouncementsTable()
    {
        var table = _migration.UpOperations
            .OfType<CreateTableOperation>()
            .Single(x => x.Name == "PlatformAnnouncements");

        table.Columns.Select(x => x.Name).Should().BeEquivalentTo(new[]
        {
            "Id",
            "Title",
            "Message",
            "Channel",
            "Audience",
            "TargetSellerUserId",
            "CreatedByUserId",
            "RecipientCount",
            "CreatedAtUtc",
            "UpdatedAtUtc"
        });
    }

    [Fact]
    public void Up_ShouldCreateIdempotencyArtifacts()
    {
        var indexes = _migration.UpOperations.OfType<CreateIndexOperation>().ToList();

        indexes.Should().Contain(x =>
            x.Table == "SellerInboxItems"
            && x.IsUnique
            && x.Columns.SequenceEqual(new[] { "OccurrenceKey" }));

        indexes.Should().Contain(x =>
            x.Table == "SellerInboxItems"
            && x.Columns.SequenceEqual(new[] { "RecipientUserId", "IsRead" }));

        indexes.Should().Contain(x =>
            x.Table == "PlatformAnnouncements"
            && x.Columns.SequenceEqual(new[] { "TargetSellerUserId" }));
    }

    [Fact]
    public void Up_ShouldAddPreferredDueDayCheckConstraint()
    {
        var operations = _migration.UpOperations.OfType<AddCheckConstraintOperation>().ToList();
        var addColumn = _migration.UpOperations
            .OfType<AddColumnOperation>()
            .Single(x => x.Table == "SellerSubscriptions" && x.Name == "PreferredDueDay");

        addColumn.IsNullable.Should().BeTrue();
        operations.Should().Contain(x => x.Name == "CK_SellerSubscriptions_PreferredDueDay");
    }

    [Fact]
    public void Up_ShouldNotTouchNotifications()
    {
        _migration.UpOperations.Should().NotContain(operation => TouchesNotifications(operation));
    }

    private static bool TouchesNotifications(MigrationOperation operation) => operation switch
    {
        CreateTableOperation table => table.Name == "Notifications",
        CreateIndexOperation index => index.Table == "Notifications",
        DropIndexOperation drop => drop.Table == "Notifications",
        _ => false
    };

    [Fact]
    public void Down_ShouldDropTheNewObjects()
    {
        var drops = _migration.DownOperations.OfType<DropTableOperation>().Select(x => x.Name);

        drops.Should().Contain(new[] { "SellerInboxItems", "PlatformAnnouncements" });
    }
}
