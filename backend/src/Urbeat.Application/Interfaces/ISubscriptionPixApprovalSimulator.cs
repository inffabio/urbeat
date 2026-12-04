namespace Urbeat.Application.Interfaces;

public interface ISubscriptionPixApprovalSimulator
{
    Task<SubscriptionPixApprovalResult> ApproveAsync(
        Guid chargeId, Guid storeId, Guid adminUserId, string? ipAddress, CancellationToken cancellationToken);
}

public sealed record SubscriptionPixApprovalResult(
    SubscriptionPixApprovalOutcome Outcome,
    DateTime? PaidAtUtc = null);

public enum SubscriptionPixApprovalOutcome
{
    NotFound,
    Conflict,
    Applied,
    AlreadyPaid
}
