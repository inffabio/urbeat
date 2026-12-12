using Urbeat.Application.DTOs;

namespace Urbeat.Application.Interfaces;

public interface ISellerSubscriptionStatusService
{
    Task<ContractSellerSubscriptionResultDto> ContractAsync(
        Guid sellerUserId,
        ContractSellerSubscriptionRequestDto request,
        string? ipAddress,
        CancellationToken cancellationToken = default);

    Task UpsertAsync(UpsertSellerSubscriptionStatusRequestDto request, CancellationToken cancellationToken = default);

    Task<SellerSubscriptionMyResponseDto> GetMySubscriptionAsync(Guid sellerUserId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Registra o dia de vencimento preferencial (1 a 28). Uma cobrança futura em
    /// aberto acompanha o novo dia; uma cobrança já vencida não se move.
    /// </summary>
    Task<SellerSubscriptionDueDayUpdateResultDto> UpdateMyDueDayAsync(
        Guid sellerUserId,
        int preferredDueDay,
        string? ipAddress = null,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<SellerSubscriptionChargeHistoryItemDto>> ListMyChargeHistoryAsync(
        Guid sellerUserId,
        CancellationToken cancellationToken = default);
}
