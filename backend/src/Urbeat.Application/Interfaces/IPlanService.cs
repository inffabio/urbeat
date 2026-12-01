using Urbeat.Application.DTOs;

namespace Urbeat.Application.Interfaces;

public interface IPlanService
{
    Task<PagedPlanResponseDto> ListPagedAsync(
        PlanPageQueryDto query,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<PlanResponseDto>> ListAllAsync(CancellationToken cancellationToken = default);

    Task<IReadOnlyList<PlanResponseDto>> ListActiveAsync(CancellationToken cancellationToken = default);

    Task<PublicPlanOfferResponseDto> GetPublicOfferAsync(CancellationToken cancellationToken = default);

    Task<PlanResponseDto?> CreateAsync(CreatePlanRequestDto request, CancellationToken cancellationToken = default);

    /// <summary>
    /// Edita o plano e reprecifica os contratos vigentes que o usam: assinaturas sem data de
    /// encerramento e cobranças ainda sem pagamento no gateway passam a valer o preço atual do
    /// plano. <paramref name="changedByUserId"/> identifica o administrador responsável pela
    /// auditoria; <paramref name="ipAddress"/> é a origem da requisição.
    /// </summary>
    Task<PlanResponseDto?> UpdateAsync(
        Guid planId,
        UpdatePlanRequestDto request,
        Guid? changedByUserId = null,
        string? ipAddress = null,
        CancellationToken cancellationToken = default);

    Task<PlanResponseDto?> UpdateStatusAsync(Guid planId, bool isActive, CancellationToken cancellationToken = default);

    Task<GatewayConfigurationResponseDto?> GetGatewayConfigurationAsync(
        Guid planId,
        CancellationToken cancellationToken = default);

    Task<GatewayConfigurationResponseDto?> UpdateGatewayConfigurationAsync(
        Guid planId,
        UpdateGatewayConfigurationRequestDto request,
        CancellationToken cancellationToken = default);
}
