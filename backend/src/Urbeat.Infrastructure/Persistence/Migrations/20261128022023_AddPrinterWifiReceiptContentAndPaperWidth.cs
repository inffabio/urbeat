using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Urbeat.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddPrinterWifiReceiptContentAndPaperWidth : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ItemPriceLayout",
                table: "StorePrinterConfigs",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "auto");

            migrationBuilder.AddColumn<string>(
                name: "PaperWidth",
                table: "StorePrinterConfigs",
                type: "character varying(10)",
                maxLength: 10,
                nullable: false,
                defaultValue: "58mm");

            migrationBuilder.AddColumn<bool>(
                name: "PrintAddress",
                table: "StorePrinterConfigs",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<bool>(
                name: "PrintDeliveryDriver",
                table: "StorePrinterConfigs",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<bool>(
                name: "PrintItemOptions",
                table: "StorePrinterConfigs",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<bool>(
                name: "PrintOrderNotes",
                table: "StorePrinterConfigs",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<bool>(
                name: "PrintPhoneNumber",
                table: "StorePrinterConfigs",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<string>(
                name: "PrinterCatalogId",
                table: "StorePrinterConfigs",
                type: "character varying(80)",
                maxLength: 80,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "WifiIpAddress",
                table: "StorePrinterConfigs",
                type: "character varying(45)",
                maxLength: 45,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "WifiPort",
                table: "StorePrinterConfigs",
                type: "integer",
                nullable: false,
                defaultValue: 9100);

            // Before WifiIpAddress existed the frontend stored the Wi-Fi printer IP in MacAddress.
            // Only rows whose preset is a Wi-Fi one are copied: for Bluetooth presets MacAddress is
            // a real MAC and must stay untouched. The dotted-quad check keeps a Wi-Fi preset that
            // still carries a real MAC from being copied into the IP field. MacAddress is not
            // cleared, so a rollback keeps the old value usable.
            migrationBuilder.Sql("""
                UPDATE "StorePrinterConfigs" c
                SET "WifiIpAddress" = c."MacAddress"
                FROM "PrinterPresets" p
                WHERE c."PrinterPresetId" = p."Id"
                  AND p."ConnectionType" = 'wifi'
                  AND c."WifiIpAddress" IS NULL
                  AND c."MacAddress" ~ '^([0-9]{1,3}\.){3}[0-9]{1,3}$';
                """);

            // The preset already declares the paper width; use it so no store changes layout on
            // deploy. StorePrinterConfigs without a matching preset keep the 58mm column default.
            migrationBuilder.Sql("""
                UPDATE "StorePrinterConfigs" c
                SET "PaperWidth" = p."PaperWidth"
                FROM "PrinterPresets" p
                WHERE c."PrinterPresetId" = p."Id"
                  AND p."PaperWidth" IN ('58mm', '80mm');
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "ItemPriceLayout",
                table: "StorePrinterConfigs");

            migrationBuilder.DropColumn(
                name: "PaperWidth",
                table: "StorePrinterConfigs");

            migrationBuilder.DropColumn(
                name: "PrintAddress",
                table: "StorePrinterConfigs");

            migrationBuilder.DropColumn(
                name: "PrintDeliveryDriver",
                table: "StorePrinterConfigs");

            migrationBuilder.DropColumn(
                name: "PrintItemOptions",
                table: "StorePrinterConfigs");

            migrationBuilder.DropColumn(
                name: "PrintOrderNotes",
                table: "StorePrinterConfigs");

            migrationBuilder.DropColumn(
                name: "PrintPhoneNumber",
                table: "StorePrinterConfigs");

            migrationBuilder.DropColumn(
                name: "PrinterCatalogId",
                table: "StorePrinterConfigs");

            migrationBuilder.DropColumn(
                name: "WifiIpAddress",
                table: "StorePrinterConfigs");

            migrationBuilder.DropColumn(
                name: "WifiPort",
                table: "StorePrinterConfigs");
        }
    }
}
