using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Urbeat.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddAndroidPrintAgent : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_OrderPrintJobs_OrderId",
                table: "OrderPrintJobs");

            migrationBuilder.AddColumn<string>(
                name: "DeliveryMode",
                table: "StorePrinterConfigs",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "browser");

            migrationBuilder.AddColumn<string>(
                name: "ClaimToken",
                table: "OrderPrintJobs",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "ClaimedByDeviceId",
                table: "OrderPrintJobs",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "ClaimedUntilUtc",
                table: "OrderPrintJobs",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "DeliveryChannel",
                table: "OrderPrintJobs",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<bool>(
                name: "IsReprint",
                table: "OrderPrintJobs",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<byte[]>(
                name: "Payload",
                table: "OrderPrintJobs",
                type: "bytea",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PayloadSha256",
                table: "OrderPrintJobs",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "TargetSnapshotJson",
                table: "OrderPrintJobs",
                type: "character varying(4000)",
                maxLength: 4000,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "PrintAgentDevices",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    StoreId = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    TokenHash = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Platform = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    AppVersion = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    LastSeenAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    RevokedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PrintAgentDevices", x => x.Id);
                    table.ForeignKey(
                        name: "FK_PrintAgentDevices_Stores_StoreId",
                        column: x => x.StoreId,
                        principalTable: "Stores",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "PrintAgentPairingCodes",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    StoreId = table.Column<Guid>(type: "uuid", nullable: false),
                    SellerUserId = table.Column<Guid>(type: "uuid", nullable: false),
                    CodeHash = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    ExpiresAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ConsumedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PrintAgentPairingCodes", x => x.Id);
                    table.ForeignKey(
                        name: "FK_PrintAgentPairingCodes_Stores_StoreId",
                        column: x => x.StoreId,
                        principalTable: "Stores",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_OrderPrintJobs_Channel_StoreId_Status_Cursor",
                table: "OrderPrintJobs",
                columns: new[] { "DeliveryChannel", "StoreId", "Status", "Cursor" });

            migrationBuilder.CreateIndex(
                name: "IX_OrderPrintJobs_OrderId",
                table: "OrderPrintJobs",
                column: "OrderId",
                unique: true,
                filter: "\"IsReprint\" = false");

            migrationBuilder.CreateIndex(
                name: "IX_PrintAgentDevices_StoreId",
                table: "PrintAgentDevices",
                column: "StoreId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_PrintAgentDevices_TokenHash",
                table: "PrintAgentDevices",
                column: "TokenHash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_PrintAgentPairingCodes_CodeHash",
                table: "PrintAgentPairingCodes",
                column: "CodeHash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_PrintAgentPairingCodes_StoreId_ExpiresAtUtc",
                table: "PrintAgentPairingCodes",
                columns: new[] { "StoreId", "ExpiresAtUtc" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Every order could hold several rows once reprints existed; the unfiltered unique index
            // this rollback restores accepts only one per order. Keeping the reprint rows would make
            // the rollback fail with a duplicate key, and deleting them would silently lose the
            // record of a ticket the seller was told to check — so the rollback is refused while any
            // reprint exists, and the operator decides what to do with them. This runs first, while
            // "IsReprint" still exists.
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "OrderPrintJobs" WHERE "IsReprint" = true) THEN
                        RAISE EXCEPTION
                            'Cannot roll back AddAndroidPrintAgent: reprint rows exist in OrderPrintJobs. '
                            'Review or delete the rows with "IsReprint" = true before retrying.';
                    END IF;
                END
                $$;
                """);

            migrationBuilder.DropTable(
                name: "PrintAgentDevices");

            migrationBuilder.DropTable(
                name: "PrintAgentPairingCodes");

            migrationBuilder.DropIndex(
                name: "IX_OrderPrintJobs_Channel_StoreId_Status_Cursor",
                table: "OrderPrintJobs");

            migrationBuilder.DropIndex(
                name: "IX_OrderPrintJobs_OrderId",
                table: "OrderPrintJobs");

            migrationBuilder.DropColumn(
                name: "DeliveryMode",
                table: "StorePrinterConfigs");

            migrationBuilder.DropColumn(
                name: "ClaimToken",
                table: "OrderPrintJobs");

            migrationBuilder.DropColumn(
                name: "ClaimedByDeviceId",
                table: "OrderPrintJobs");

            migrationBuilder.DropColumn(
                name: "ClaimedUntilUtc",
                table: "OrderPrintJobs");

            migrationBuilder.DropColumn(
                name: "DeliveryChannel",
                table: "OrderPrintJobs");

            migrationBuilder.DropColumn(
                name: "IsReprint",
                table: "OrderPrintJobs");

            migrationBuilder.DropColumn(
                name: "Payload",
                table: "OrderPrintJobs");

            migrationBuilder.DropColumn(
                name: "PayloadSha256",
                table: "OrderPrintJobs");

            migrationBuilder.DropColumn(
                name: "TargetSnapshotJson",
                table: "OrderPrintJobs");

            migrationBuilder.CreateIndex(
                name: "IX_OrderPrintJobs_OrderId",
                table: "OrderPrintJobs",
                column: "OrderId",
                unique: true);
        }
    }
}
