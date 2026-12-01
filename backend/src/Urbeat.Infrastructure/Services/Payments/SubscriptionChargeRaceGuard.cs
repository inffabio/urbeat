using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Urbeat.Infrastructure.Services.Payments;

/// <summary>
/// Reconhece a violação de unicidade que significa "outra requisição já aplicou esta transição"
/// nas tabelas da assinatura: o <c>EventKey</c> de <c>SubscriptionWebhookEvents</c>, o
/// <c>GatewayPaymentId</c> da cobrança, a <c>IdempotencyKey</c> do ciclo seguinte (a resposta
/// síncrona e o webhook podem abrir o mesmo ciclo em paralelo) e o <c>GatewayChargeId</c> do
/// histórico. Qualquer outra violação de unicidade é um defeito e precisa subir como erro.
/// </summary>
internal static class SubscriptionChargeRaceGuard
{
    private static readonly string[] RaceConstraints =
    [
        "SubscriptionWebhookEvents",
        "IX_SellerSubscriptionCharges_GatewayPaymentId",
        "IX_SellerSubscriptionCharges_IdempotencyKey",
        "IX_SellerSubscriptionChargeHistories_GatewayChargeId"
    ];

    public static bool LostTheRace(DbUpdateException exception)
    {
        // SQLSTATE 23505 é o único estado que representa corrida perdida; falhas de validação,
        // transação ou FK continuam subindo para o chamador decidir.
        if (exception.InnerException is not PostgresException
            {
                SqlState: PostgresErrorCodes.UniqueViolation
            } pg)
        {
            return false;
        }

        return RaceConstraints.Any(
            constraint => pg.MessageText.Contains(constraint, StringComparison.OrdinalIgnoreCase));
    }
}
