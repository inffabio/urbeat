using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Urbeat.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddPerStoreSequentialOrderCodes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Orders_Code",
                table: "Orders");

            migrationBuilder.CreateTable(
                name: "StoreOrderCodeCounters",
                columns: table => new
                {
                    StoreId = table.Column<Guid>(type: "uuid", nullable: false),
                    LastSequence = table.Column<int>(type: "integer", nullable: false, defaultValue: 0)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StoreOrderCodeCounters", x => x.StoreId);
                    table.CheckConstraint("CK_StoreOrderCodeCounters_LastSequence", "\"LastSequence\" >= 0 AND \"LastSequence\" <= 25999974");
                    table.ForeignKey(
                        name: "FK_StoreOrderCodeCounters_Stores_StoreId",
                        column: x => x.StoreId,
                        principalTable: "Stores",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.Sql("""
                WITH historical_codes AS (
                    SELECT
                        "StoreId",
                        CASE
                            WHEN "Code" ~ '^[0-9]{6}[A-Z]$'
                            THEN ((ASCII(RIGHT("Code", 1)) - ASCII('A')) * 999999
                                + SUBSTRING("Code" FROM 1 FOR 6)::integer)
                            ELSE 0
                        END AS sequence
                    FROM "Orders"
                ),
                highest_codes AS (
                    SELECT "StoreId", MAX(sequence) AS last_sequence
                    FROM historical_codes
                    WHERE sequence BETWEEN 1 AND 25999974
                    GROUP BY "StoreId"
                )
                INSERT INTO "StoreOrderCodeCounters" ("StoreId", "LastSequence")
                SELECT "StoreId", last_sequence
                FROM highest_codes;
                """);

            migrationBuilder.CreateIndex(
                name: "IX_Orders_StoreId_Code",
                table: "Orders",
                columns: new[] { "StoreId", "Code" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "StoreOrderCodeCounters");

            migrationBuilder.DropIndex(
                name: "IX_Orders_StoreId_Code",
                table: "Orders");

            migrationBuilder.CreateIndex(
                name: "IX_Orders_Code",
                table: "Orders",
                column: "Code",
                unique: true);
        }
    }
}
