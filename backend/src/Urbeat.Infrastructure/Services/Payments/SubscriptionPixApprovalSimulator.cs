using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Subscriptions;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.Infrastructure.Services.Payments;

public sealed class SubscriptionPixApprovalSimulator(
    ApplicationDbContext dbContext,
    IEfUnitOfWork unitOfWork,
    ISubscriptionPaymentReconciler reconciler) : ISubscriptionPixApprovalSimulator
{
    public async Task<SubscriptionPixApprovalResult> ApproveAsync(
        Guid chargeId, Guid storeId, Guid adminUserId, string? ipAddress, CancellationToken cancellationToken)
    {
        try
        {
            return await ApplyUnderLockAsync(chargeId, storeId, adminUserId, ipAddress, cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            return await ReadAfterRaceAsync(chargeId, storeId, cancellationToken);
        }
        catch (DbUpdateException exception) when (SubscriptionChargeRaceGuard.LostTheRace(exception))
        {
            return await ReadAfterRaceAsync(chargeId, storeId, cancellationToken);
        }
    }

    private async Task<SubscriptionPixApprovalResult> ApplyUnderLockAsync(
        Guid chargeId, Guid storeId, Guid adminUserId, string? ipAddress, CancellationToken cancellationToken)
    {
        await using var transaction = dbContext.Database.IsRelational()
            ? await dbContext.Database.BeginTransactionAsync(cancellationToken)
            : null;

        if (transaction is not null)
        {
            // Must match the lock taken by subscription payment creation and PIX cancellation.
            var key = $"subscription-charge:{chargeId}";
            await dbContext.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtext({key}))", cancellationToken);
        }

        // The reconciler must use the same tracked charge and original concurrency stamp we validate.
        var charge = await dbContext.SellerSubscriptionCharges
            .SingleOrDefaultAsync(x => x.Id == chargeId && x.StoreId == storeId, cancellationToken);
        var replay = GetReplayOrRejection(charge);
        if (replay is not null)
        {
            return replay;
        }

        var pending = charge!;
        if (await dbContext.SellerSubscriptionCharges.AsNoTracking()
                .Where(x => x.StoreId == storeId && x.SellerUserId == pending.SellerUserId
                    && x.Status != SellerSubscriptionChargeStatus.Paid
                    && x.Status != SellerSubscriptionChargeStatus.Cancelled)
                .OrderBy(x => x.DueDateUtc).ThenBy(x => x.CreatedAtUtc).ThenBy(x => x.Id)
                .Select(x => x.Id).FirstOrDefaultAsync(cancellationToken) != chargeId)
        {
            return new(SubscriptionPixApprovalOutcome.Conflict);
        }

        // Match PostgreSQL's timestamp precision so the response and a replay report the same instant.
        var now = DateTime.UtcNow;
        var paidAtUtc = now.AddTicks(-(now.Ticks % TimeSpan.TicksPerMicrosecond));
        if (pending.PaymentExpiresAtUtc is not { } expiresAtUtc || expiresAtUtc <= now)
        {
            return new(SubscriptionPixApprovalOutcome.Conflict);
        }

        var payment = new SubscriptionGatewayPayment(
            pending.GatewayPaymentId!, "approved", "accredited", pending.Amount, "BRL", "pix", "bank_transfer",
            chargeId.ToString(), QrCode: null, QrCodeBase64: null, TicketUrl: null, ExpiresAtUtc: null,
            PaidAtUtc: paidAtUtc, IsSimulated: true,
            RawPayload: JsonSerializer.Serialize(new { simulated = true, source = "local-test-route", chargeId }));

        if (!await reconciler.ApplyAsync(pending.Id, payment, ipAddress, cancellationToken))
        {
            // The reconciler can stage events even when it declines a transition. Do not save them here.
            dbContext.ChangeTracker.Clear();
            return new(SubscriptionPixApprovalOutcome.Conflict);
        }

        dbContext.AuditLogs.Add(new AuditLog
        {
            UserId = adminUserId,
            Event = "SubscriptionPixApprovalSimulated",
            Entity = nameof(SellerSubscriptionCharge),
            EntityId = chargeId,
            Description = $"Local test approval of subscription PIX {payment.PaymentId}.",
            IpAddress = ipAddress
        });
        await unitOfWork.SaveChangesAsync(cancellationToken);
        if (transaction is not null)
        {
            await transaction.CommitAsync(cancellationToken);
        }

        return new(SubscriptionPixApprovalOutcome.Applied, pending.PaidAtUtc);
    }

    private Task<SellerSubscriptionCharge?> FindChargeAsync(Guid chargeId, Guid storeId, CancellationToken cancellationToken)
        => dbContext.SellerSubscriptionCharges.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == chargeId && x.StoreId == storeId, cancellationToken);

    private async Task<SubscriptionPixApprovalResult> ReadAfterRaceAsync(
        Guid chargeId, Guid storeId, CancellationToken cancellationToken)
    {
        dbContext.ChangeTracker.Clear();
        var persisted = await FindChargeAsync(chargeId, storeId, cancellationToken);
        return GetReplayOrRejection(persisted) ?? new(SubscriptionPixApprovalOutcome.Conflict);
    }

    private static SubscriptionPixApprovalResult? GetReplayOrRejection(SellerSubscriptionCharge? charge)
    {
        if (charge is null)
        {
            return new(SubscriptionPixApprovalOutcome.NotFound);
        }

        if (charge.IsSandbox
            || charge.Gateway != "MercadoPago"
            || charge.GatewayPaymentMethodId != "pix"
            || charge.GatewayPaymentTypeId != "bank_transfer"
            || !IsLocalPaymentId(charge.GatewayPaymentId))
        {
            return new(SubscriptionPixApprovalOutcome.Conflict);
        }

        return charge.Status switch
        {
            SellerSubscriptionChargeStatus.Paid when charge.PaidAtUtc is { } paidAt =>
                new(SubscriptionPixApprovalOutcome.AlreadyPaid, paidAt),
            SellerSubscriptionChargeStatus.Pending when charge.PaidAtUtc is null => null,
            _ => new(SubscriptionPixApprovalOutcome.Conflict)
        };
    }

    private static bool IsLocalPaymentId(string? id)
        // The local Orders adapter generates ORDSIM + yyyyMMddHHmmss + a number from 1000 to 9999.
        => id is { Length: 24 } && id.StartsWith("ORDSIM", StringComparison.Ordinal)
            && id.AsSpan(6).IndexOfAnyExceptInRange('0', '9') < 0 && id[20] != '0'
            && DateTime.TryParseExact(id.AsSpan(6, 14), "yyyyMMddHHmmss", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out _);
}
