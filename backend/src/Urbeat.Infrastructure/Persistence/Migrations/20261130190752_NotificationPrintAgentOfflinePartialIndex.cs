using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Urbeat.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class NotificationPrintAgentOfflinePartialIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Notifications_RecipientUserId_OrderId_Type",
                table: "Notifications");

            migrationBuilder.CreateIndex(
                name: "IX_Notifications_RecipientUserId_OrderId_Type",
                table: "Notifications",
                columns: new[] { "RecipientUserId", "OrderId", "Type" },
                unique: true,
                filter: "\"Type\" <> 11");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Notifications_RecipientUserId_OrderId_Type",
                table: "Notifications");

            migrationBuilder.CreateIndex(
                name: "IX_Notifications_RecipientUserId_OrderId_Type",
                table: "Notifications",
                columns: new[] { "RecipientUserId", "OrderId", "Type" },
                unique: true);
        }
    }
}
