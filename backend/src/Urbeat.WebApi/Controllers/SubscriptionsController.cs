using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Urbeat.WebApi.Controllers;

[ApiController]
[Route("api/subscriptions")]
public sealed class SubscriptionsController : ControllerBase
{
    private readonly IPlanService _planService;
    private readonly ISellerSubscriptionStatusService _sellerSubscriptionStatusService;
    private readonly ISellerSubscriptionPaymentService _sellerSubscriptionPaymentService;
    private readonly IStoreRequestContext _storeContext;

    public SubscriptionsController(
        IPlanService planService,
        ISellerSubscriptionStatusService sellerSubscriptionStatusService,
        ISellerSubscriptionPaymentService sellerSubscriptionPaymentService,
        IStoreRequestContext storeContext)
    {
        _planService = planService;
        _sellerSubscriptionStatusService = sellerSubscriptionStatusService;
        _sellerSubscriptionPaymentService = sellerSubscriptionPaymentService;
        _storeContext = storeContext;
    }

    // Contracting/cancelling a plan is not delegable: the administrator keeps read-only access.
    [HttpGet("plans")]
    [Authorize(Policy = AuthorizationPolicies.SellerOnly)]
    [ProducesResponseType<IReadOnlyList<PlanResponseDto>>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> ListActivePlans(CancellationToken cancellationToken)
    {
        var plans = await _planService.ListActiveAsync(cancellationToken);
        return Ok(plans);
    }

    [HttpPost("contract")]
    [Authorize(Policy = AuthorizationPolicies.SellerOnly)]
    [ProducesResponseType<ContractSellerSubscriptionResponseDto>(StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> Contract(
        [FromBody] ContractSellerSubscriptionRequestDto request,
        CancellationToken cancellationToken)
    {
        var sellerUserId = _storeContext.EffectiveSellerUserId;
        if (sellerUserId is null)
        {
            return Unauthorized();
        }

        var result = await _sellerSubscriptionStatusService.ContractAsync(
            sellerUserId.Value,
            request,
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            cancellationToken);

        if (result.NotFound)
        {
            return NotFound();
        }

        if (result.Forbidden)
        {
            return Forbid();
        }

        if (result.InvalidPlan)
        {
            return BadRequest(new { error = "Plan is invalid or inactive." });
        }

        if (result.InvalidBillingPeriod)
        {
            return BadRequest(new { error = "The selected plan does not support this billing period." });
        }

        if (result.DowngradeNotAllowed)
        {
            return Conflict(new { error = "Plan changes are upgrade-only." });
        }

        if (result.PaymentInProgress)
        {
            return Conflict(new
            {
                error = "There is a payment in progress for the current plan. Cancel the PIX or wait for the payment confirmation before upgrading.",
                code = "subscription_payment_in_progress"
            });
        }

        if (result.AlreadyContracted)
        {
            return Conflict(new { error = "Store already has a contracted subscription." });
        }

        return StatusCode(StatusCodes.Status201Created, result.Subscription);
    }

    [HttpGet("my")]
    [Authorize(Policy = AuthorizationPolicies.StoreAccess)]
    [ProducesResponseType<SellerSubscriptionMyResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> GetMySubscription(CancellationToken cancellationToken)
    {
        var sellerUserId = _storeContext.EffectiveSellerUserId;
        if (sellerUserId is null)
        {
            return Unauthorized();
        }

        var response = await _sellerSubscriptionStatusService.GetMySubscriptionAsync(sellerUserId.Value, cancellationToken);
        return Ok(response);
    }

    /// <summary>
    /// Define o dia de vencimento preferencial (1 a 28). Uma cobrança futura em aberto
    /// acompanha o novo dia; uma cobrança já vencida mantém a data original. Com um
    /// pagamento iniciado no gateway responde 409 para não conflitar com o processamento.
    /// </summary>
    [HttpPut("my/due-day")]
    [Authorize(Policy = AuthorizationPolicies.SellerOnly)]
    [ProducesResponseType<SellerSubscriptionDueDayUpdateResultDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UpdateMyDueDay(
        [FromBody] UpdateSellerSubscriptionDueDayRequestDto request,
        CancellationToken cancellationToken)
    {
        var sellerUserId = _storeContext.EffectiveSellerUserId;
        if (sellerUserId is null)
        {
            return Unauthorized();
        }

        var result = await _sellerSubscriptionStatusService.UpdateMyDueDayAsync(
            sellerUserId.Value,
            request.PreferredDueDay,
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            cancellationToken);

        if (result.Outcome == SellerDueDayUpdateOutcome.SubscriptionNotFound)
        {
            return NotFound();
        }

        if (result.Outcome == SellerDueDayUpdateOutcome.PaymentInProgress)
        {
            return Conflict(new
            {
                error = "There is a payment in progress for the open charge. Wait for its confirmation before changing the due day.",
                code = "subscription_payment_in_progress"
            });
        }

        if (result.Outcome == SellerDueDayUpdateOutcome.InvalidDueDay)
        {
            return BadRequest(new { error = "PreferredDueDay must be between 1 and 28." });
        }

        return Ok(result);
    }

    [HttpGet("my/charges")]
    [Authorize(Policy = AuthorizationPolicies.StoreAccess)]
    [ProducesResponseType<IReadOnlyList<SellerSubscriptionChargeHistoryItemDto>>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> GetMyChargeHistory(CancellationToken cancellationToken)
    {
        var sellerUserId = _storeContext.EffectiveSellerUserId;
        if (sellerUserId is null)
        {
            return Unauthorized();
        }

        var response = await _sellerSubscriptionStatusService.ListMyChargeHistoryAsync(sellerUserId.Value, cancellationToken);
        return Ok(response);
    }

    /// <summary>
    /// Dados públicos (chave pública, valor, pagador) para montar o Payment Brick
    /// do cartão. Pagar a mensalidade não é delegável ao administrador.
    /// </summary>
    [HttpGet("payment-brick")]
    [Authorize(Policy = AuthorizationPolicies.SellerOnly)]
    [ProducesResponseType<SubscriptionPaymentBrickConfigurationDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetPaymentBrickConfiguration(
        [FromQuery] Guid chargeId,
        CancellationToken cancellationToken)
    {
        var sellerUserId = _storeContext.EffectiveSellerUserId;
        if (sellerUserId is null)
        {
            return Unauthorized();
        }

        var configuration = await _sellerSubscriptionPaymentService.GetPaymentBrickConfigurationAsync(
            sellerUserId.Value,
            chargeId,
            cancellationToken);

        return configuration is null ? NotFound() : Ok(configuration);
    }

    /// <summary>
    /// Cria o pagamento no Mercado Pago (PIX ou cartão) e reconcilia a cobrança.
    /// Uma cobrança de outra loja responde 404 para não revelar ids de terceiros.
    /// </summary>
    [HttpPost("charges/{chargeId:guid}/payments")]
    [Authorize(Policy = AuthorizationPolicies.SellerOnly)]
    [ProducesResponseType<CreateSubscriptionChargePaymentResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    [ProducesResponseType(StatusCodes.Status502BadGateway)]
    public async Task<IActionResult> CreateChargePayment(
        Guid chargeId,
        [FromBody] CreateSubscriptionChargePaymentRequestDto request,
        CancellationToken cancellationToken)
    {
        var sellerUserId = _storeContext.EffectiveSellerUserId;
        if (sellerUserId is null)
        {
            return Unauthorized();
        }

        var result = await _sellerSubscriptionPaymentService.CreatePaymentAsync(
            sellerUserId.Value,
            chargeId,
            request,
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            cancellationToken);

        if (result.NotFound)
        {
            return NotFound();
        }

        if (result.Conflict)
        {
            return Conflict(new { error = result.ConflictReason });
        }

        if (result.ValidationError is not null)
        {
            return BadRequest(new { error = result.ValidationError });
        }

        if (result.GatewayUnavailable)
        {
            return StatusCode(StatusCodes.Status502BadGateway, new { error = result.GatewayError });
        }

        if (result.GatewayError is not null)
        {
            return BadRequest(new { error = result.GatewayError });
        }

        return Ok(result.Response);
    }

    /// <summary>Estado da cobrança para o polling da tela enquanto o PIX aguarda pagamento.</summary>
    [HttpGet("charges/{chargeId:guid}")]
    [Authorize(Policy = AuthorizationPolicies.SellerOnly)]
    [ProducesResponseType<CurrentSubscriptionChargeDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetCharge(Guid chargeId, CancellationToken cancellationToken)
    {
        var sellerUserId = _storeContext.EffectiveSellerUserId;
        if (sellerUserId is null)
        {
            return Unauthorized();
        }

        var charge = await _sellerSubscriptionPaymentService.GetChargeAsync(
            sellerUserId.Value,
            chargeId,
            cancellationToken);

        return charge is null ? NotFound() : Ok(charge);
    }

    /// <summary>
    /// "Já paguei, verificar agora": consulta o Mercado Pago pelo pagamento da cobrança e aplica o
    /// estado devolvido. Sem corpo — o id da cobrança é a única entrada. Uma cobrança de outra loja
    /// responde 404 para não revelar ids de terceiros.
    /// </summary>
    [HttpPost("charges/{chargeId:guid}/verify")]
    [Authorize(Policy = AuthorizationPolicies.SellerOnly)]
    [ProducesResponseType<VerifySubscriptionChargeResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status502BadGateway)]
    public async Task<IActionResult> VerifyCharge(Guid chargeId, CancellationToken cancellationToken)
    {
        var sellerUserId = _storeContext.EffectiveSellerUserId;
        if (sellerUserId is null)
        {
            return Unauthorized();
        }

        var result = await _sellerSubscriptionPaymentService.VerifyChargeAsync(
            sellerUserId.Value,
            chargeId,
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            cancellationToken);

        if (result.NotFound)
        {
            return NotFound();
        }

        if (result.GatewayUnavailable)
        {
            return StatusCode(StatusCodes.Status502BadGateway, new { error = result.GatewayError });
        }

        return Ok(result.Response);
    }

    /// <summary>
    /// Cancela o PIX em aberto no Mercado Pago para liberar o pagamento com cartão sem esperar a
    /// expiração. Sem corpo — o id da cobrança é a única entrada. Repetir o POST é seguro: um PIX
    /// já cancelado devolve o estado persistido sem consultar o gateway. Uma cobrança de outra loja
    /// responde 404 para não revelar ids de terceiros.
    /// </summary>
    [HttpPost("charges/{chargeId:guid}/pix/cancel")]
    [Authorize(Policy = AuthorizationPolicies.SellerOnly)]
    [ProducesResponseType<CancelSubscriptionChargePixResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    [ProducesResponseType(StatusCodes.Status502BadGateway)]
    public async Task<IActionResult> CancelChargePix(Guid chargeId, CancellationToken cancellationToken)
    {
        var sellerUserId = _storeContext.EffectiveSellerUserId;
        if (sellerUserId is null)
        {
            return Unauthorized();
        }

        var result = await _sellerSubscriptionPaymentService.CancelPixAsync(
            sellerUserId.Value,
            chargeId,
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            cancellationToken);

        if (result.NotFound)
        {
            return NotFound();
        }

        if (result.Conflict)
        {
            return Conflict(new { error = result.ConflictReason });
        }

        if (result.GatewayUnavailable)
        {
            return StatusCode(StatusCodes.Status502BadGateway, new { error = result.GatewayError });
        }

        return Ok(result.Response);
    }
}
