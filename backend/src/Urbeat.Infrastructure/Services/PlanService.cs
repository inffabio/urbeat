using System.Globalization;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Plans;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;

namespace Urbeat.Infrastructure.Services;

public sealed class PlanService : IPlanService
{
    public const string DefaultGatewayProvider = "Asaas";

    /// <summary>Evento de auditoria gravado em toda edição de plano.</summary>
    public const string PlanPriceUpdatedAuditEvent = "PlanPriceUpdated";

    /// <summary>Motivo gravado em <see cref="SellerSubscriptionChange"/> ao reprecificar.</summary>
    public const string SubscriptionRepricingChangeReason = "PlanPriceUpdate";

    private const int DefaultPageSize = 20;
    private const int MaxPageSize = 100;

    private readonly ApplicationDbContext _dbContext;
    private readonly IEfUnitOfWork _efUnitOfWork;
    private readonly ILogger<PlanService> _logger;

    public PlanService(
        ApplicationDbContext dbContext,
        IEfUnitOfWork efUnitOfWork,
        ILogger<PlanService>? logger = null)
    {
        _dbContext = dbContext;
        _efUnitOfWork = efUnitOfWork;
        _logger = logger ?? NullLogger<PlanService>.Instance;
    }

    public async Task<PagedPlanResponseDto> ListPagedAsync(
        PlanPageQueryDto query,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(query);

        var page = query.Page < 1 ? 1 : Math.Min(query.Page, 1_000_000);
        var pageSize = query.PageSize < 1 ? DefaultPageSize : Math.Min(query.PageSize, MaxPageSize);

        // Count on the unordered set, then order and page: the catalog keeps a deterministic
        // level/name order so page boundaries never repeat or skip a plan.
        var baseQuery = _dbContext.Plans.AsNoTracking();
        var totalItems = await baseQuery.CountAsync(cancellationToken);
        var totalPages = totalItems == 0 ? 0 : (int)Math.Ceiling(totalItems / (double)pageSize);

        var plans = await baseQuery
            .OrderBy(x => x.Level)
            .ThenBy(x => x.Name)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(cancellationToken);

        return new PagedPlanResponseDto
        {
            Page = page,
            PageSize = pageSize,
            TotalItems = totalItems,
            TotalPages = totalPages,
            Items = plans.Select(Map).ToList()
        };
    }

    public async Task<IReadOnlyList<PlanResponseDto>> ListAllAsync(CancellationToken cancellationToken = default)
    {
        var plans = await _dbContext.Plans
            .AsNoTracking()
            .OrderBy(x => x.Level)
            .ThenBy(x => x.Name)
            .ToListAsync(cancellationToken);

        return plans.Select(Map).ToList();
    }

    public async Task<IReadOnlyList<PlanResponseDto>> ListActiveAsync(CancellationToken cancellationToken = default)
    {
        var plans = await _dbContext.Plans
            .AsNoTracking()
            .Where(x => x.IsActive && (x.MonthlyEnabled || x.AnnualEnabled))
            .OrderBy(x => x.Level)
            .ThenBy(x => x.Amount)
            .ThenBy(x => x.Name)
            .ToListAsync(cancellationToken);

        return plans.Select(Map).ToList();
    }

    public async Task<PublicPlanOfferResponseDto> GetPublicOfferAsync(CancellationToken cancellationToken = default)
    {
        var plans = await _dbContext.Plans
            .AsNoTracking()
            .Where(x => x.IsActive && (x.MonthlyEnabled || x.AnnualEnabled))
            .OrderBy(x => x.Level)
            .ThenBy(x => x.Amount)
            .ThenBy(x => x.Name)
            .ToListAsync(cancellationToken);

        return new PublicPlanOfferResponseDto
        {
            Plans = plans.Select(MapPublic).ToList()
        };
    }

    public async Task<PlanResponseDto?> CreateAsync(CreatePlanRequestDto request, CancellationToken cancellationToken = default)
    {
        var normalizedName = request.Name.Trim();
        var exists = await _dbContext.Plans
            .AsNoTracking()
            .AnyAsync(x => x.Name == normalizedName, cancellationToken);

        if (exists)
        {
            return null;
        }

        var plan = new Plan
        {
            Name = normalizedName,
            Amount = request.EffectiveMonthlyAmount,
            Description = request.Description?.Trim() ?? string.Empty,
            IsActive = request.IsActive,
            TrialDays = request.TrialDays ?? Plan.DefaultTrialDays,
            MonthlyEnabled = request.EffectiveMonthlyEnabled,
            AnnualEnabled = request.EffectiveAnnualEnabled,
            AnnualDiscountPercent = request.EffectiveAnnualDiscountPercent,
            Level = request.EffectiveLevel,
            BenefitsJson = PlanBenefits.Serialize(request.Benefits)
        };

        await _dbContext.Plans.AddAsync(plan, cancellationToken);
        await _efUnitOfWork.SaveChangesAsync(cancellationToken);

        return Map(plan);
    }

    public async Task<PlanResponseDto?> UpdateAsync(
        Guid planId,
        UpdatePlanRequestDto request,
        Guid? changedByUserId = null,
        string? ipAddress = null,
        CancellationToken cancellationToken = default)
    {
        for (var attempt = 0; ; attempt++)
        {
            await using var transaction = _dbContext.Database.IsRelational()
                ? await _dbContext.Database.BeginTransactionAsync(cancellationToken)
                : null;

            if (transaction is not null)
            {
                // Serializa edições concorrentes do mesmo plano durante o read-modify-write das
                // assinaturas e cobranças; o lock cai no commit/rollback. A contratação
                // (`SellerSubscriptionStatusService.ContractAsync`) toma apenas
                // `seller-subscription:{storeId}` e não espera por este lock: um contrato criado
                // durante a edição pode nascer com o preço anterior e é corrigido pela próxima
                // edição. Cobranças já enviadas ao gateway nunca são reprecificadas.
                await AcquireLockAsync($"plan-pricing:{planId}", cancellationToken);
            }

            try
            {
                var plan = await ApplyUpdateAsync(planId, request, changedByUserId, ipAddress, cancellationToken);

                if (plan is null)
                {
                    return null;
                }

                await _efUnitOfWork.SaveChangesAsync(cancellationToken);

                if (transaction is not null)
                {
                    await transaction.CommitAsync(cancellationToken);
                }

                return Map(plan);
            }
            catch (DbUpdateConcurrencyException) when (attempt == 0)
            {
                // O webhook ou o reconciler moveu uma cobrança do plano para `Pending` entre a
                // leitura e a gravação. A gravação perdeu a corrida: descarta o que está em
                // memória e relê o estado real antes de uma única nova tentativa. Uma segunda
                // falha é conflito persistente e sobe para o chamador.
                if (transaction is not null)
                {
                    await transaction.RollbackAsync(cancellationToken);
                }

                _dbContext.ChangeTracker.Clear();
                _logger.LogInformation(
                    "Plan {PlanId} update lost a concurrency race; retrying once.",
                    planId);
            }
        }
    }

    /// <summary>
    /// Aplica a edição, reprecifica os contratos vigentes do plano e grava a auditoria. Roda
    /// dentro da transação e do lock de <see cref="UpdateAsync"/>.
    /// </summary>
    private async Task<Plan?> ApplyUpdateAsync(
        Guid planId,
        UpdatePlanRequestDto request,
        Guid? changedByUserId,
        string? ipAddress,
        CancellationToken cancellationToken)
    {
        var plan = await _dbContext.Plans
            .SingleOrDefaultAsync(x => x.Id == planId, cancellationToken);

        if (plan is null)
        {
            return null;
        }

        var normalizedName = request.Name.Trim();
        var duplicateName = await _dbContext.Plans
            .AsNoTracking()
            .AnyAsync(x => x.Id != planId && x.Name == normalizedName, cancellationToken);

        if (duplicateName)
        {
            return null;
        }

        var previousMonthlyAmount = plan.Amount;
        var previousAnnualAmount = plan.AnnualAmount;

        plan.Name = normalizedName;
        plan.Amount = request.EffectiveMonthlyAmount ?? plan.Amount;
        plan.Description = request.Description?.Trim() ?? string.Empty;
        plan.TrialDays = request.TrialDays ?? plan.TrialDays;
        plan.MonthlyEnabled = request.MonthlyEnabled ?? plan.MonthlyEnabled;
        plan.AnnualEnabled = request.AnnualEnabled ?? plan.AnnualEnabled;
        plan.AnnualDiscountPercent = request.AnnualDiscountPercent ?? plan.AnnualDiscountPercent;
        plan.Level = request.Level ?? plan.Level;

        if (request.Benefits is not null)
        {
            plan.BenefitsJson = PlanBenefits.Serialize(request.Benefits);
        }

        // Uma edição não pode deixar o plano sem nenhuma periodicidade contratável.
        if (!plan.MonthlyEnabled && !plan.AnnualEnabled)
        {
            plan.MonthlyEnabled = true;
        }

        var summary = await RepriceSubscriptionsAsync(plan, changedByUserId, cancellationToken);

        _dbContext.AuditLogs.Add(new AuditLog
        {
            UserId = changedByUserId,
            ActorUserId = changedByUserId,
            Event = PlanPriceUpdatedAuditEvent,
            Entity = nameof(Plan),
            EntityId = plan.Id,
            IpAddress = ipAddress,
            Description = BuildRepricingDescription(
                plan,
                previousMonthlyAmount,
                previousAnnualAmount,
                summary)
        });

        plan.MarkAsUpdated();
        return plan;
    }

    /// <summary>
    /// O preço do plano é a autoridade: todo contrato vigente do plano passa a valer o preço
    /// atual, para cima ou para baixo. Só são tocadas cobranças que ainda não têm nenhum objeto
    /// no gateway — reprecificar uma cobrança já enviada quebraria a confirmação do pagamento
    /// (o valor devolvido pelo gateway não bateria com o cobrado). Histórico, cobranças pagas,
    /// pendentes e encerradas e assinaturas sem vínculo ou já encerradas ficam intactos.
    /// </summary>
    private async Task<PlanRepricingSummary> RepriceSubscriptionsAsync(
        Plan plan,
        Guid? changedByUserId,
        CancellationToken cancellationToken)
    {
        var subscriptions = await _dbContext.SellerSubscriptions
            .Where(x => x.PlanId == plan.Id && x.EndDateUtc == null)
            .ToListAsync(cancellationToken);

        var repricedSubscriptionIds = new List<Guid>();
        var repricedSubscriptions = 0;
        var ignoredSubscriptions = 0;

        foreach (var subscription in subscriptions)
        {
            if (!plan.Supports(subscription.BillingPeriod))
            {
                // Desabilitar uma periodicidade não pode derrubar a edição nem converter o
                // contrato em silêncio; o administrador precisa tratar esse contrato à parte.
                ignoredSubscriptions++;
                _logger.LogWarning(
                    "Plan {PlanId} no longer supports {BillingPeriod}; subscription {SubscriptionId} keeps its previous amount {Amount}.",
                    plan.Id,
                    subscription.BillingPeriod,
                    subscription.Id,
                    subscription.PlanAmount);
                continue;
            }

            repricedSubscriptionIds.Add(subscription.Id);

            var newAmount = plan.GetAmountFor(subscription.BillingPeriod);
            var previousPlanName = subscription.PlanName;
            var previousAmount = subscription.PlanAmount;
            var amountChanged = previousAmount != newAmount;
            var nameChanged = previousPlanName != plan.Name;

            if (amountChanged)
            {
                subscription.PlanAmount = newAmount;
            }

            if (nameChanged)
            {
                subscription.PlanName = plan.Name;
            }

            if (amountChanged || nameChanged)
            {
                subscription.MarkAsUpdated();
            }

            if (!amountChanged)
            {
                continue;
            }

            repricedSubscriptions++;

            if (changedByUserId is not null)
            {
                _dbContext.SellerSubscriptionChanges.Add(new SellerSubscriptionChange
                {
                    SubscriptionId = subscription.Id,
                    SellerUserId = subscription.SellerUserId,
                    PreviousPlanId = plan.Id,
                    PreviousPlanName = previousPlanName,
                    PreviousPlanAmount = previousAmount,
                    PreviousBillingPeriod = subscription.BillingPeriod,
                    PreviousPlanLevel = subscription.PlanLevelSnapshot,
                    NewPlanId = plan.Id,
                    NewPlanName = plan.Name,
                    NewPlanAmount = newAmount,
                    NewBillingPeriod = subscription.BillingPeriod,
                    NewPlanLevel = subscription.PlanLevelSnapshot,
                    ChangedAtUtc = DateTime.UtcNow,
                    ChangedByUserId = changedByUserId.Value,
                    Reason = SubscriptionRepricingChangeReason
                });
            }
        }

        if (repricedSubscriptionIds.Count == 0)
        {
            return new PlanRepricingSummary(repricedSubscriptions, ignoredSubscriptions, 0, 0);
        }

        var charges = await _dbContext.SellerSubscriptionCharges
            .Where(x => x.SubscriptionId.HasValue
                        && repricedSubscriptionIds.Contains(x.SubscriptionId.Value)
                        && x.Status == SellerSubscriptionChargeStatus.AwaitingGateway
                        && x.GatewayPaymentId == null)
            .ToListAsync(cancellationToken);

        var updatedCharges = 0;
        var ignoredCharges = 0;

        foreach (var charge in charges)
        {
            if (!plan.Supports(charge.BillingPeriod))
            {
                ignoredCharges++;
                _logger.LogWarning(
                    "Plan {PlanId} no longer supports {BillingPeriod}; charge {ChargeId} keeps its previous amount {Amount}.",
                    plan.Id,
                    charge.BillingPeriod,
                    charge.Id,
                    charge.Amount);
                continue;
            }

            var newAmount = plan.GetAmountFor(charge.BillingPeriod);
            var changed = false;

            if (charge.Amount != newAmount)
            {
                charge.Amount = newAmount;
                changed = true;
            }

            if (charge.PlanNameSnapshot != plan.Name)
            {
                charge.PlanNameSnapshot = plan.Name;
                changed = true;
            }

            if (!changed)
            {
                continue;
            }

            charge.MarkAsUpdated();
            updatedCharges++;
        }

        return new PlanRepricingSummary(
            repricedSubscriptions,
            ignoredSubscriptions,
            updatedCharges,
            ignoredCharges);
    }

    private static string BuildRepricingDescription(
        Plan plan,
        decimal previousMonthlyAmount,
        decimal previousAnnualAmount,
        PlanRepricingSummary summary)
    {
        var culture = CultureInfo.GetCultureInfo("pt-BR");

        return string.Format(
            culture,
            "Plano \"{0}\": mensal {1:0.00} -> {2:0.00}, anual {3:0.00} -> {4:0.00}. " +
            "Assinaturas reprecificadas: {5}; cobranças em aberto atualizadas: {6}. " +
            "Ignoradas por periodicidade desabilitada: {7} assinatura(s), {8} cobrança(s).",
            plan.Name,
            previousMonthlyAmount,
            plan.MonthlyAmount,
            previousAnnualAmount,
            plan.AnnualAmount,
            summary.RepricedSubscriptions,
            summary.UpdatedCharges,
            summary.IgnoredSubscriptions,
            summary.IgnoredCharges);
    }

    private readonly record struct PlanRepricingSummary(
        int RepricedSubscriptions,
        int IgnoredSubscriptions,
        int UpdatedCharges,
        int IgnoredCharges);

    public async Task<PlanResponseDto?> UpdateStatusAsync(Guid planId, bool isActive, CancellationToken cancellationToken = default)
    {
        var plan = await _dbContext.Plans
            .SingleOrDefaultAsync(x => x.Id == planId, cancellationToken);

        if (plan is null)
        {
            return null;
        }

        // Desativar o plano não altera assinaturas existentes: os snapshots já
        // gravados continuam valendo e não são recalculados aqui.
        plan.IsActive = isActive;
        plan.MarkAsUpdated();
        await _efUnitOfWork.SaveChangesAsync(cancellationToken);

        return Map(plan);
    }

    public async Task<GatewayConfigurationResponseDto?> GetGatewayConfigurationAsync(
        Guid planId,
        CancellationToken cancellationToken = default)
    {
        var planExists = await _dbContext.Plans
            .AsNoTracking()
            .AnyAsync(x => x.Id == planId, cancellationToken);

        if (!planExists)
        {
            return null;
        }

        var configuration = await _dbContext.SubscriptionGatewayConfigurations
            .AsNoTracking()
            .SingleOrDefaultAsync(x => x.PlanId == planId, cancellationToken);

        return configuration is null
            ? EmptyGatewayConfiguration(planId)
            : MapGateway(configuration);
    }

    public async Task<GatewayConfigurationResponseDto?> UpdateGatewayConfigurationAsync(
        Guid planId,
        UpdateGatewayConfigurationRequestDto request,
        CancellationToken cancellationToken = default)
    {
        var planExists = await _dbContext.Plans
            .AsNoTracking()
            .AnyAsync(x => x.Id == planId, cancellationToken);

        if (!planExists)
        {
            return null;
        }

        for (var attempt = 0; attempt < 2; attempt++)
        {
            await using var transaction = _dbContext.Database.IsRelational()
                ? await _dbContext.Database.BeginTransactionAsync(cancellationToken)
                : null;

            if (transaction is not null)
            {
                // Serializa o upsert por plano. O índice único continua sendo a
                // autoridade para writers externos; o catch abaixo cobre a corrida.
                await AcquireLockAsync($"plan-gateway:{planId}", cancellationToken);
            }

            try
            {
                var configuration = await _dbContext.SubscriptionGatewayConfigurations
                    .SingleOrDefaultAsync(x => x.PlanId == planId, cancellationToken);

                if (configuration is null)
                {
                    configuration = new SubscriptionGatewayConfiguration { PlanId = planId };
                    await _dbContext.SubscriptionGatewayConfigurations.AddAsync(configuration, cancellationToken);
                }

                ApplyGatewayConfiguration(configuration, request);
                configuration.MarkAsUpdated();

                await _efUnitOfWork.SaveChangesAsync(cancellationToken);

                if (transaction is not null)
                {
                    await transaction.CommitAsync(cancellationToken);
                }

                return MapGateway(configuration);
            }
            catch (DbUpdateException exception) when (IsUniqueViolation(exception))
            {
                if (transaction is not null)
                {
                    await transaction.RollbackAsync(cancellationToken);
                }

                _dbContext.ChangeTracker.Clear();

                if (attempt == 1)
                {
                    // Writer externo persistente: devolve o estado atual em vez de 500.
                    return await GetGatewayConfigurationAsync(planId, cancellationToken);
                }
            }
        }

        // Duas violações consecutivas indicam writer externo persistente. Devolve
        // o estado atual de forma determinística em vez de 500.
        return await GetGatewayConfigurationAsync(planId, cancellationToken);
    }

    private static void ApplyGatewayConfiguration(
        SubscriptionGatewayConfiguration configuration,
        UpdateGatewayConfigurationRequestDto request)
    {
        configuration.Provider = string.IsNullOrWhiteSpace(request.Provider)
            ? DefaultGatewayProvider
            : request.Provider.Trim();
        configuration.Environment = string.IsNullOrWhiteSpace(request.Environment)
            ? "Sandbox"
            : request.Environment.Trim();
        configuration.ApiBaseUrl = request.ApiBaseUrl?.Trim() ?? string.Empty;
        configuration.WebhookUrl = request.WebhookUrl?.Trim() ?? string.Empty;
        configuration.IsEnabled = request.IsEnabled;

        // Referências apontam para o Vault/secret store; nenhum segredo em texto
        // plano é gravado neste banco. Null preserva; string vazia remove.
        if (request.ApiKeySecretReference is not null)
        {
            configuration.ApiKeySecretReference = request.ApiKeySecretReference.Trim();
        }

        if (request.WebhookSecretReference is not null)
        {
            configuration.WebhookSecretReference = request.WebhookSecretReference.Trim();
        }
    }

    private async Task AcquireLockAsync(string key, CancellationToken cancellationToken)
    {
        if (!_dbContext.Database.IsRelational())
        {
            return;
        }

        await _dbContext.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock(hashtext({key}))",
            cancellationToken);
    }

    private static bool IsUniqueViolation(DbUpdateException exception)
        => exception.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation
        };

    private static PlanResponseDto Map(Plan plan)
    {
        return new PlanResponseDto
        {
            Id = plan.Id,
            Name = plan.Name,
            Amount = plan.MonthlyAmount,
            MonthlyAmount = plan.MonthlyAmount,
            AnnualAmount = plan.AnnualAmount,
            AnnualDiscountPercent = plan.AnnualDiscountPercent,
            MonthlyEnabled = plan.MonthlyEnabled,
            AnnualEnabled = plan.AnnualEnabled,
            Description = plan.Description,
            IsActive = plan.IsActive,
            TrialDays = plan.TrialDays,
            Benefits = PlanBenefits.Deserialize(plan.BenefitsJson),
            Level = plan.Level
        };
    }

    private static PublicPlanOfferItemDto MapPublic(Plan plan)
    {
        return new PublicPlanOfferItemDto
        {
            Id = plan.Id,
            Name = plan.Name,
            Amount = plan.MonthlyAmount,
            MonthlyAmount = plan.MonthlyAmount,
            AnnualAmount = plan.AnnualAmount,
            AnnualDiscountPercent = plan.AnnualDiscountPercent,
            MonthlyEnabled = plan.MonthlyEnabled,
            AnnualEnabled = plan.AnnualEnabled,
            Description = plan.Description,
            TrialDays = plan.TrialDays,
            Benefits = PlanBenefits.Deserialize(plan.BenefitsJson),
            Level = plan.Level
        };
    }

    private static GatewayConfigurationResponseDto EmptyGatewayConfiguration(Guid planId) => new()
    {
        Id = Guid.Empty,
        PlanId = planId,
        Provider = DefaultGatewayProvider,
        Environment = "Sandbox",
        ApiBaseUrl = string.Empty,
        WebhookUrl = string.Empty,
        HasApiKey = false,
        HasWebhookSecret = false,
        IsEnabled = false,
        UpdatedAtUtc = null
    };

    private static GatewayConfigurationResponseDto MapGateway(SubscriptionGatewayConfiguration configuration) => new()
    {
        Id = configuration.Id,
        PlanId = configuration.PlanId,
        Provider = configuration.Provider,
        Environment = configuration.Environment,
        ApiBaseUrl = configuration.ApiBaseUrl,
        WebhookUrl = configuration.WebhookUrl,
        HasApiKey = !string.IsNullOrWhiteSpace(configuration.ApiKeySecretReference),
        HasWebhookSecret = !string.IsNullOrWhiteSpace(configuration.WebhookSecretReference),
        IsEnabled = configuration.IsEnabled,
        UpdatedAtUtc = configuration.UpdatedAtUtc ?? configuration.CreatedAtUtc
    };
}
