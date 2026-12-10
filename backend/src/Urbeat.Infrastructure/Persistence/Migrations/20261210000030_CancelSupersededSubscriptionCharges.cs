using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Urbeat.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class CancelSupersededSubscriptionCharges : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Loja que trocou de plano antes do upgrade cancelar a cobrança anterior ficou com a
            // carga em aberto do plano antigo. A tela e o pagamento escolhem a carga aberta mais
            // antiga, então ela continuava sendo a cobrada. Cargas já enviadas ao gateway
            // (GatewayPaymentId preenchido) e as de outros status não são tocadas. As recusadas
            // (4) sem gateway entram junto: continuam pagáveis e sofreriam do mesmo defeito.
            // Cargas legadas sem SubscriptionId ou sem PlanId na assinatura ficam de fora porque
            // não há como provar que o plano divergiu; reabri-las por engano seria pior que
            // deixá-las como estão.
            migrationBuilder.Sql("""
                UPDATE "SellerSubscriptionCharges" AS c
                SET "Status" = 5,
                    "UpdatedAtUtc" = NOW()
                FROM "SellerSubscriptions" AS s
                WHERE c."SubscriptionId" = s."Id"
                  AND c."Status" IN (1, 4)
                  AND c."GatewayPaymentId" IS NULL
                  AND c."PlanId" IS NOT NULL
                  AND s."PlanId" IS NOT NULL
                  AND c."PlanId" <> s."PlanId";
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Sem reversão: cancelar a carga antiga não destrói dado e reabri-la reintroduziria o
            // defeito (a loja voltaria a ser cobrada pelo plano anterior).
        }
    }
}
