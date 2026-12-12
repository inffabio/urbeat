using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Urbeat.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddSellerBillingInboxAndDueDay : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "PreferredDueDay",
                table: "SellerSubscriptions",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "PlatformAnnouncements",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Title = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    Message = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
                    Channel = table.Column<int>(type: "integer", nullable: false),
                    Audience = table.Column<int>(type: "integer", nullable: false),
                    TargetSellerUserId = table.Column<Guid>(type: "uuid", nullable: true),
                    CreatedByUserId = table.Column<Guid>(type: "uuid", nullable: false),
                    RecipientCount = table.Column<int>(type: "integer", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PlatformAnnouncements", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "SellerInboxItems",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    RecipientUserId = table.Column<Guid>(type: "uuid", nullable: false),
                    StoreId = table.Column<Guid>(type: "uuid", nullable: true),
                    Kind = table.Column<int>(type: "integer", nullable: false),
                    Channel = table.Column<int>(type: "integer", nullable: false),
                    Title = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    Message = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
                    LinkUrl = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    AnnouncementId = table.Column<Guid>(type: "uuid", nullable: true),
                    OccurrenceKey = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    IsRead = table.Column<bool>(type: "boolean", nullable: false),
                    ReadAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    EmailSentAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SellerInboxItems", x => x.Id);
                    table.ForeignKey(
                        name: "FK_SellerInboxItems_PlatformAnnouncements_AnnouncementId",
                        column: x => x.AnnouncementId,
                        principalTable: "PlatformAnnouncements",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.AddCheckConstraint(
                name: "CK_SellerSubscriptions_PreferredDueDay",
                table: "SellerSubscriptions",
                sql: "\"PreferredDueDay\" IS NULL OR (\"PreferredDueDay\" >= 1 AND \"PreferredDueDay\" <= 28)");

            migrationBuilder.CreateIndex(
                name: "IX_PlatformAnnouncements_CreatedAtUtc",
                table: "PlatformAnnouncements",
                column: "CreatedAtUtc");

            migrationBuilder.CreateIndex(
                name: "IX_PlatformAnnouncements_TargetSellerUserId",
                table: "PlatformAnnouncements",
                column: "TargetSellerUserId");

            migrationBuilder.CreateIndex(
                name: "IX_SellerInboxItems_AnnouncementId",
                table: "SellerInboxItems",
                column: "AnnouncementId");

            migrationBuilder.CreateIndex(
                name: "IX_SellerInboxItems_OccurrenceKey",
                table: "SellerInboxItems",
                column: "OccurrenceKey",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_SellerInboxItems_RecipientUserId_CreatedAtUtc",
                table: "SellerInboxItems",
                columns: new[] { "RecipientUserId", "CreatedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_SellerInboxItems_RecipientUserId_IsRead",
                table: "SellerInboxItems",
                columns: new[] { "RecipientUserId", "IsRead" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "SellerInboxItems");

            migrationBuilder.DropTable(
                name: "PlatformAnnouncements");

            migrationBuilder.DropCheckConstraint(
                name: "CK_SellerSubscriptions_PreferredDueDay",
                table: "SellerSubscriptions");

            migrationBuilder.DropColumn(
                name: "PreferredDueDay",
                table: "SellerSubscriptions");
        }
    }
}
