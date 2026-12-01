using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Urbeat.Infrastructure.Services.Payments;

namespace Urbeat.UnitTests.Infrastructure.Services.Payments;

/// <summary>
/// O guard precisa reconhecer exatamente as corridas previstas das tabelas da assinatura —
/// incluindo a <c>IdempotencyKey</c> do ciclo seguinte, que a resposta síncrona e o webhook podem
/// tentar abrir em paralelo — e nunca engolir outra falha de unicidade como se fosse replay.
/// </summary>
public sealed class SubscriptionChargeRaceGuardTests
{
    [Theory]
    [InlineData("IX_SellerSubscriptionCharges_GatewayPaymentId")]
    [InlineData("IX_SellerSubscriptionCharges_IdempotencyKey")]
    [InlineData("IX_SellerSubscriptionChargeHistories_GatewayChargeId")]
    [InlineData("SubscriptionWebhookEvents")]
    public void LostTheRace_ShouldReturnTrue_ForTheSubscriptionUniqueConstraints(string constraint)
    {
        SubscriptionChargeRaceGuard.LostTheRace(
                UniqueViolation($"duplicate key value violates unique constraint \"{constraint}\""))
            .Should().BeTrue();
    }

    [Fact]
    public void LostTheRace_ShouldReturnFalse_ForAnUnrelatedUniqueConstraint()
    {
        SubscriptionChargeRaceGuard.LostTheRace(
                UniqueViolation("duplicate key value violates unique constraint \"IX_PaymentWebhookEvents_Gateway_EventKey\""))
            .Should().BeFalse("outra violação de unicidade é defeito e precisa subir como erro");
    }

    [Fact]
    public void LostTheRace_ShouldReturnFalse_ForANonUniquePostgresFailure()
    {
        var exception = new DbUpdateException(
            "save failed",
            new PostgresException(
                "insert or update on table \"SellerSubscriptionCharges\" violates foreign key constraint",
                "ERROR",
                "ERROR",
                PostgresErrorCodes.ForeignKeyViolation));

        SubscriptionChargeRaceGuard.LostTheRace(exception).Should().BeFalse();
    }

    [Fact]
    public void LostTheRace_ShouldReturnFalse_WhenTheInnerExceptionIsNotPostgres()
    {
        SubscriptionChargeRaceGuard.LostTheRace(new DbUpdateException("save failed", new InvalidOperationException()))
            .Should().BeFalse();
    }

    [Fact]
    public void LostTheRace_ShouldReturnFalse_WhenThereIsNoInnerException()
    {
        SubscriptionChargeRaceGuard.LostTheRace(new DbUpdateException("save failed")).Should().BeFalse();
    }

    private static DbUpdateException UniqueViolation(string message)
        => new("save failed", new PostgresException(message, "ERROR", "ERROR", PostgresErrorCodes.UniqueViolation));
}
