using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Urbeat.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddMercadoPagoSubscriptionChargePayment : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Gateway",
                table: "SellerSubscriptionCharges",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "GatewayPaymentId",
                table: "SellerSubscriptionCharges",
                type: "character varying(120)",
                maxLength: 120,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "GatewayPaymentMethodId",
                table: "SellerSubscriptionCharges",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "GatewayPaymentTypeId",
                table: "SellerSubscriptionCharges",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "GatewayStatus",
                table: "SellerSubscriptionCharges",
                type: "character varying(60)",
                maxLength: 60,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "GatewayStatusDetail",
                table: "SellerSubscriptionCharges",
                type: "character varying(120)",
                maxLength: 120,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "LastPaymentAttemptAtUtc",
                table: "SellerSubscriptionCharges",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PaidAtUtc",
                table: "SellerSubscriptionCharges",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PaymentExpiresAtUtc",
                table: "SellerSubscriptionCharges",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "QrCode",
                table: "SellerSubscriptionCharges",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "QrCodeBase64",
                table: "SellerSubscriptionCharges",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "ReminderEmailSentAtUtc",
                table: "SellerSubscriptionCharges",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "TicketUrl",
                table: "SellerSubscriptionCharges",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "ConcurrencyStamp",
                table: "SellerSubscriptionCharges",
                type: "uuid",
                nullable: false,
                defaultValueSql: "gen_random_uuid()");

            migrationBuilder.CreateIndex(
                name: "IX_SellerSubscriptionCharges_GatewayPaymentId",
                table: "SellerSubscriptionCharges",
                column: "GatewayPaymentId",
                unique: true,
                filter: "\"GatewayPaymentId\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_SellerSubscriptionCharges_Status_DueDateUtc",
                table: "SellerSubscriptionCharges",
                columns: new[] { "Status", "DueDateUtc" });

            // O seeder não reescreve valores existentes: quem já foi semeado com 3
            // dias precisa migrar para a janela de lembrete pedida (5 dias).
            migrationBuilder.Sql(
                "UPDATE \"SystemParameters\" SET \"Value\" = '5' WHERE \"Key\" = 'Subscription.DueSoonDays' AND \"Value\" = '3';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_SellerSubscriptionCharges_GatewayPaymentId",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropIndex(
                name: "IX_SellerSubscriptionCharges_Status_DueDateUtc",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "Gateway",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "GatewayPaymentId",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "GatewayPaymentMethodId",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "GatewayPaymentTypeId",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "GatewayStatus",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "GatewayStatusDetail",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "LastPaymentAttemptAtUtc",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "PaidAtUtc",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "PaymentExpiresAtUtc",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "QrCode",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "QrCodeBase64",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "ReminderEmailSentAtUtc",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "TicketUrl",
                table: "SellerSubscriptionCharges");

            migrationBuilder.DropColumn(
                name: "ConcurrencyStamp",
                table: "SellerSubscriptionCharges");

            // Reverte só o valor semeado por esta migration: uma janela já personalizada em
            // produção é preservada no rollback.
            migrationBuilder.Sql("UPDATE \"SystemParameters\" SET \"Value\" = '3' WHERE \"Key\" = 'Subscription.DueSoonDays' AND \"Value\" = '5';");
        }
    }
}
