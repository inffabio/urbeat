using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Urbeat.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;

namespace Urbeat.Infrastructure.Services;

public sealed class SellerSubscriptionStatusService : ISellerSubscriptionStatusService
{
    private const int DefaultDueSoonDays = 5;
    private const string DueSoonDaysParameterKey = "Subscription.DueSoonDays";

    private readonly ApplicationDbContext _dbContext;
    private readonly IEfUnitOfWork _efUnitOfWork;
    private readonly IAsaasSubscriptionAdapter _asaasSubscriptionAdapter;
    private readonly ISystemParameterService _systemParameterService;

    public SellerSubscriptionStatusService(
        ApplicationDbContext dbContext,
        IEfUnitOfWork efUnitOfWork,
        IAsaasSubscriptionAdapter asaasSubscriptionAdapter,
        ISystemParameterService systemParameterService)
    {
        _dbContext = dbContext;
        _efUnitOfWork = efUnitOfWork;
        _asaasSubscriptionAdapter = asaasSubscriptionAdapter;
        _systemParameterService = systemParameterService;
    }

    public async Task<ContractSellerSubscriptionResultDto> ContractAsync(
        Guid sellerUserId,
        ContractSellerSubscriptionRequestDto request,
        string? ipAddress,
        CancellationToken cancellationToken = default)
    {
        var store = await _dbContext.Stores
            .SingleOrDefaultAsync(x => x.Id == request.StoreId, cancellationToken);

        if (store is null)
        {
            return new ContractSellerSubscriptionResultDto { NotFound = true };
        }

        if (store.OwnerUserId != sellerUserId)
        {
            return new ContractSellerSubscriptionResultDto { Forbidden = true };
        }

        var plan = await _dbContext.Plans
            .AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == request.PlanId && x.IsActive, cancellationToken);

        if (plan is null)
        {
            return new ContractSellerSubscriptionResultDto { InvalidPlan = true };
        }

        var billingPeriod = request.EffectiveBillingPeriod;
        if (!plan.Supports(billingPeriod))
        {
            return new ContractSellerSubscriptionResultDto { InvalidBillingPeriod = true };
        }

        await using var transaction = _dbContext.Database.IsRelational()
            ? await _dbContext.Database.BeginTransactionAsync(cancellationToken)
            : null;

        if (transaction is not null)
        {
            // Serializa contratação/upgrade por loja. Duas requisições simultâneas
            // passam a observar o estado uma da outra em vez de inserirem em paralelo.
            await AcquireLockAsync($"seller-subscription:{store.Id}", cancellationToken);
        }

        var existing = await _dbContext.SellerSubscriptions
            .SingleOrDefaultAsync(x => x.StoreId == request.StoreId, cancellationToken);

        var activePlanCount = await _dbContext.Plans
            .AsNoTracking()
            .CountAsync(x => x.IsActive && (x.MonthlyEnabled || x.AnnualEnabled), cancellationToken);

        if (existing is not null && existing.PlanId == plan.Id)
        {
            return new ContractSellerSubscriptionResultDto { AlreadyContracted = true };
        }

        var currentLevel = existing?.PlanLevelSnapshot ?? 0;
        if (existing is not null && existing.PlanId is not null)
        {
            // Upgrade-only: o servidor nunca aceita a troca direta para um plano
            // de nível igual ou inferior, mesmo que o cliente chame a API.
            if (!plan.IsSuperiorTo(new Plan { Level = currentLevel }))
            {
                return new ContractSellerSubscriptionResultDto { DowngradeNotAllowed = true };
            }

            if (activePlanCount <= 1)
            {
                return new ContractSellerSubscriptionResultDto { AlreadyContracted = true };
            }
        }

        if (existing is not null)
        {
            // Um pagamento já criado no gateway (PIX gerado ou cartão em análise) pode ser
            // aprovado a qualquer momento e cobrar o valor do plano atual. Trocar o plano
            // antes desse desfecho deixaria a loja pagando o valor antigo depois do upgrade,
            // então o upgrade espera: o lojista cancela o PIX ou aguarda a confirmação.
            var hasPaymentInProgress = await _dbContext.SellerSubscriptionCharges
                .AsNoTracking()
                .AnyAsync(x => x.SellerUserId == sellerUserId
                               && x.StoreId == store.Id
                               && x.Status == SellerSubscriptionChargeStatus.Pending
                               && x.GatewayPaymentId != null,
                    cancellationToken);

            if (hasPaymentInProgress)
            {
                return new ContractSellerSubscriptionResultDto { PaymentInProgress = true };
            }
        }

        var sellerUser = await _dbContext.Users
            .AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == sellerUserId, cancellationToken);

        if (sellerUser is null)
        {
            return new ContractSellerSubscriptionResultDto { Forbidden = true };
        }

        var now = DateTime.UtcNow;
        var subscription = existing ?? new SellerSubscription
        {
            StoreId = store.Id,
            SellerUserId = sellerUserId
        };

        if (existing is not null)
        {
            await _dbContext.SellerSubscriptionChanges.AddAsync(new SellerSubscriptionChange
            {
                SubscriptionId = existing.Id,
                SellerUserId = sellerUserId,
                PreviousPlanId = existing.PlanId,
                PreviousPlanName = existing.PlanName,
                PreviousPlanAmount = existing.PlanAmount,
                PreviousBillingPeriod = existing.BillingPeriod,
                PreviousPlanLevel = existing.PlanLevelSnapshot,
                NewPlanId = plan.Id,
                NewPlanName = plan.Name,
                NewPlanAmount = plan.GetAmountFor(billingPeriod),
                NewBillingPeriod = billingPeriod,
                NewPlanLevel = plan.Level,
                ChangedAtUtc = now,
                ChangedByUserId = sellerUserId,
                Reason = "Upgrade"
            }, cancellationToken);
        }

        // O upgrade aplica as condições do novo plano a partir da mudança e não
        // concede um novo trial: o primeiro vencimento é imediato.
        var trialStartUtc = now;
        var trialDays = existing is null ? plan.TrialDays : 0;
        var dueDateUtc = SubscriptionBillingCalculator.CalculateFirstChargeDueUtc(trialDays, trialStartUtc, now);

        ApplyPlanSnapshot(subscription, plan, billingPeriod, trialStartUtc, now, dueDateUtc, grantTrial: existing is null);

        if (existing is null)
        {
            await _dbContext.SellerSubscriptions.AddAsync(subscription, cancellationToken);
        }
        else
        {
            subscription.MarkAsUpdated();
        }

        if (existing is not null)
        {
            // O upgrade substitui o ciclo do plano anterior. Cobranças que ainda
            // não foram enviadas ao gateway continuariam abertas com o valor
            // antigo e seriam justamente as oferecidas para pagamento; sem
            // cancelá-las, a loja pagaria o valor anterior. Vale para as recusadas
            // que podem ser repagas pelo mesmo motivo. Cobranças em Pending já
            // têm pagamento criado no gateway e não são canceladas aqui.
            var supersededCharges = await _dbContext.SellerSubscriptionCharges
                .Where(x => x.SellerUserId == sellerUserId
                            && x.StoreId == store.Id
                            && (x.Status == SellerSubscriptionChargeStatus.AwaitingGateway
                                || x.Status == SellerSubscriptionChargeStatus.Failed)
                            && x.GatewayPaymentId == null)
                .ToListAsync(cancellationToken);

            foreach (var supersededCharge in supersededCharges)
            {
                supersededCharge.Status = SellerSubscriptionChargeStatus.Cancelled;
                supersededCharge.MarkAsUpdated();
            }
        }

        await AddPendingChargeAsync(
            subscription,
            plan,
            billingPeriod,
            dueDateUtc,
            $"subscription:{subscription.Id}:{plan.Id}:{billingPeriod}:{existing?.PlanId?.ToString() ?? "initial"}",
            sellerUserId,
            store.Id,
            cancellationToken);

        var subscriptionStatus = await _dbContext.SellerSubscriptionStatuses
            .SingleOrDefaultAsync(x => x.SellerUserId == sellerUserId, cancellationToken);

        if (subscriptionStatus is null)
        {
            subscriptionStatus = new SellerSubscriptionStatus
            {
                SellerUserId = sellerUserId,
                NextDueDateUtc = dueDateUtc,
                BillingStatus = SellerSubscriptionBillingStatus.Active
            };

            await _dbContext.SellerSubscriptionStatuses.AddAsync(subscriptionStatus, cancellationToken);
        }
        else
        {
            // Um upgrade não regulariza inadimplência: o status vigente é preservado.
            if (existing is null)
            {
                subscriptionStatus.BillingStatus = SellerSubscriptionBillingStatus.Active;
            }

            subscriptionStatus.NextDueDateUtc = dueDateUtc;
            subscriptionStatus.MarkAsUpdated();
        }

        await _dbContext.AuditLogs.AddAsync(new AuditLog
        {
            UserId = sellerUserId,
            Event = existing is null ? "SellerSubscriptionCreated" : "SellerSubscriptionUpgraded",
            Entity = nameof(SellerSubscription),
            EntityId = subscription.Id,
            Description = existing is null
                ? $"Seller subscription created for plan '{plan.Name}' ({billingPeriod}) awaiting gateway integration."
                : $"Seller subscription upgraded to plan '{plan.Name}' ({billingPeriod}) awaiting gateway integration.",
            IpAddress = ipAddress
        }, cancellationToken);

        try
        {
            await _efUnitOfWork.SaveChangesAsync(cancellationToken);

            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }
        }
        catch (DbUpdateConcurrencyException)
        {
            // A cobrança do plano anterior é cancelada no mesmo save. Se o pagamento dela mexer
            // nessa linha ao mesmo tempo, a atualização perde a concorrência e nada é gravado:
            // devolver 500 deixaria o lojista sem saber se o upgrade aconteceu. Responde o mesmo
            // 409 de pagamento em andamento, para ele conferir e tentar de novo.
            if (transaction is not null)
            {
                await transaction.RollbackAsync(cancellationToken);
            }

            _dbContext.ChangeTracker.Clear();
            return new ContractSellerSubscriptionResultDto { PaymentInProgress = true };
        }
        catch (DbUpdateException exception) when (IsUniqueViolation(exception))
        {
            if (transaction is not null)
            {
                await transaction.RollbackAsync(cancellationToken);
            }

            _dbContext.ChangeTracker.Clear();
            return new ContractSellerSubscriptionResultDto { AlreadyContracted = true };
        }

        return new ContractSellerSubscriptionResultDto
        {
            Subscription = MapContractResponse(subscription)
        };
    }

    public async Task UpsertAsync(UpsertSellerSubscriptionStatusRequestDto request, CancellationToken cancellationToken = default)
    {
        var entity = await _dbContext.SellerSubscriptionStatuses
            .SingleOrDefaultAsync(x => x.SellerUserId == request.SellerUserId, cancellationToken);

        if (entity is null)
        {
            entity = new SellerSubscriptionStatus
            {
                SellerUserId = request.SellerUserId,
                NextDueDateUtc = request.NextDueDateUtc,
                BillingStatus = request.BillingStatus
            };

            await _dbContext.SellerSubscriptionStatuses.AddAsync(entity, cancellationToken);
        }
        else
        {
            entity.NextDueDateUtc = request.NextDueDateUtc;
            entity.BillingStatus = request.BillingStatus;
            entity.MarkAsUpdated();
        }

        // A régua de avisos lê o vencimento do status, e o e-mail lê o da assinatura: os dois
        // precisam andar juntos, como já acontece no webhook, na conciliação e no contrato.
        // Divergir as datas faz o aviso nascer com um vencimento e o e-mail sair com outro.
        var subscription = await _dbContext.SellerSubscriptions
            .SingleOrDefaultAsync(x => x.SellerUserId == request.SellerUserId, cancellationToken);

        if (subscription is not null)
        {
            subscription.NextBillingDateUtc = request.NextDueDateUtc;
        }

        await _efUnitOfWork.SaveChangesAsync(cancellationToken);
    }

    public async Task<SellerSubscriptionMyResponseDto> GetMySubscriptionAsync(Guid sellerUserId, CancellationToken cancellationToken = default)
    {
        var subscription = await _dbContext.SellerSubscriptions
            .AsNoTracking()
            .SingleOrDefaultAsync(x => x.SellerUserId == sellerUserId, cancellationToken);

        var status = await _dbContext.SellerSubscriptionStatuses
            .AsNoTracking()
            .SingleOrDefaultAsync(x => x.SellerUserId == sellerUserId, cancellationToken);

        var store = await _dbContext.Stores
            .AsNoTracking()
            .Where(x => x.OwnerUserId == sellerUserId)
            .Select(x => new { x.Id, x.IsSubscriptionBlocked })
            .SingleOrDefaultAsync(cancellationToken);

        var now = DateTime.UtcNow;

        // A cobrança corrente é a mais urgente ainda em aberto: é ela que a tela
        // apresenta para pagamento por PIX ou cartão.
        var openCharge = await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .Where(x => x.SellerUserId == sellerUserId
                        && x.Status != SellerSubscriptionChargeStatus.Paid
                        && x.Status != SellerSubscriptionChargeStatus.Cancelled)
            .OrderBy(x => x.DueDateUtc)
            .FirstOrDefaultAsync(cancellationToken);

        var currentCharge = openCharge is null ? null : SubscriptionChargeMapping.ToDto(openCharge, now);

        var storeBlocked = store?.IsSubscriptionBlocked ?? false;
        var storeId = subscription?.StoreId ?? store?.Id;

        if (status is null && subscription is null)
        {
            return new SellerSubscriptionMyResponseDto
            {
                HasSubscription = false,
                StoreId = storeId,
                LastChargeStatus = currentCharge?.StatusLabel ?? "Nao contratado",
                HasPendingGatewayCharge = currentCharge is not null,
                PendingChargeAmount = currentCharge?.Amount,
                PendingChargeDueDateUtc = currentCharge?.DueDateUtc,
                CurrentCharge = currentCharge,
                StoreBlocked = storeBlocked,
                RegularizationMessage = "Você ainda não possui assinatura ativa. Contrate um plano para operar a loja."
            };
        }

        var plan = subscription?.PlanId is Guid planId
            ? await _dbContext.Plans
                .AsNoTracking()
                .SingleOrDefaultAsync(x => x.Id == planId, cancellationToken)
            : null;

        var currentStatus = status?.BillingStatus ?? subscription!.Status;
        var nextDueDate = status?.NextDueDateUtc ?? subscription!.NextBillingDateUtc;
        var hasGatewaySubscription = subscription is not null
            && !string.IsNullOrWhiteSpace(subscription.GatewaySubscriptionId);

        var isLegacySnapshot = subscription is not null
            && string.IsNullOrEmpty(subscription.PlanDescriptionSnapshot)
            && subscription.PlanLevelSnapshot == 0
            && subscription.TrialDaysSnapshot == 0
            && subscription.TrialEndsAtUtc is null;

        var trialDays = subscription is not null && !isLegacySnapshot
            ? subscription.TrialDaysSnapshot
            : plan?.TrialDays;

        var trialEndsAtUtc = subscription?.TrialEndsAtUtc;
        if (trialEndsAtUtc is null && subscription is not null && isLegacySnapshot && plan is { TrialDays: > 0 })
        {
            // Assinaturas legadas anteriores ao snapshot de trial continuam
            // exibindo o trial calculado a partir do início persistido.
            trialEndsAtUtc = subscription.StartDateUtc.AddDays(plan.TrialDays);
        }
        else if (trialEndsAtUtc is null && subscription is not null && plan is null && !hasGatewaySubscription)
        {
            trialEndsAtUtc = subscription.NextBillingDateUtc;
        }

        var isTrialActive = !hasGatewaySubscription
            && trialEndsAtUtc.HasValue
            && trialEndsAtUtc.Value > now
            && currentStatus is not (SellerSubscriptionBillingStatus.Overdue or SellerSubscriptionBillingStatus.Blocked);

        var isTrialExpired = trialEndsAtUtc.HasValue && trialEndsAtUtc.Value <= now;

        var todayLocal = SaoPauloCalendar.GetLocalDate(now);
        var trialDaysRemaining = trialEndsAtUtc.HasValue
            ? Math.Max(0, SaoPauloCalendar.GetLocalDate(trialEndsAtUtc.Value).DayNumber - todayLocal.DayNumber)
            : (int?)null;

        var dueSoonDays = await ResolveDueSoonDaysAsync(cancellationToken);
        var dueSoonLimitUtc = SaoPauloCalendar.StartOfDayUtc(todayLocal.AddDays(dueSoonDays));
        var isDueSoon = !isTrialActive
            && nextDueDate >= now
            && nextDueDate < dueSoonLimitUtc;

        var nextChargeAmount = subscription?.PlanAmount ?? plan?.Amount;
        var billingPeriod = subscription?.BillingPeriod ?? SubscriptionBillingPeriod.Monthly;

        // A cobrança avulsa paga não preenche GatewaySubscriptionId: o histórico é
        // a fonte para saber se o lojista já quitou algum ciclo.
        var hasPaidCharge = await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .AnyAsync(x => x.SellerUserId == sellerUserId && x.Status == SellerSubscriptionChargeStatus.Paid, cancellationToken);

        return new SellerSubscriptionMyResponseDto
        {
            HasSubscription = true,
            StoreId = storeId,
            PlanId = subscription?.PlanId,
            PlanName = subscription?.PlanName ?? plan?.Name ?? "Plano MVP",
            PlanDescription = subscription?.PlanDescriptionSnapshot ?? plan?.Description,
            PlanAmount = subscription?.PlanAmount,
            BillingPeriod = billingPeriod,
            BillingPeriodLabel = billingPeriod == SubscriptionBillingPeriod.Annual ? "Anual" : "Mensal",
            PlanLevel = subscription?.PlanLevelSnapshot,
            NextChargeAmount = nextChargeAmount,
            TrialDays = trialDays,
            TrialEndsAtUtc = trialEndsAtUtc,
            IsTrialActive = isTrialActive,
            IsTrialExpired = isTrialExpired,
            TrialDaysRemaining = trialDaysRemaining,
            IsDueSoon = isDueSoon,
            HasGatewaySubscription = hasGatewaySubscription,
            HasPendingGatewayCharge = currentCharge is not null,
            PendingChargeAmount = currentCharge?.Amount,
            PendingChargeDueDateUtc = currentCharge?.DueDateUtc,
            CurrentCharge = currentCharge,
            BillingStatus = currentStatus,
            NextDueDateUtc = nextDueDate,
            PreferredDueDay = subscription?.PreferredDueDay,
            LastChargeStatus = BuildLastChargeStatus(
                currentStatus,
                isTrialActive,
                hasGatewaySubscription,
                hasPaidCharge,
                currentCharge),
            StoreBlocked = storeBlocked,
            RegularizationMessage = BuildRegularizationMessage(
                currentStatus,
                nextDueDate,
                isTrialActive,
                isDueSoon,
                trialEndsAtUtc,
                currentCharge,
                storeBlocked)
        };
    }

    public async Task<SellerSubscriptionDueDayUpdateResultDto> UpdateMyDueDayAsync(
        Guid sellerUserId,
        int preferredDueDay,
        string? ipAddress = null,
        CancellationToken cancellationToken = default)
    {
        if (preferredDueDay < SubscriptionBillingCalculator.MinPreferredDueDay
            || preferredDueDay > SubscriptionBillingCalculator.MaxPreferredDueDay)
        {
            return new SellerSubscriptionDueDayUpdateResultDto
            {
                Outcome = SellerDueDayUpdateOutcome.InvalidDueDay,
                PreferredDueDay = preferredDueDay
            };
        }

        IDbContextTransaction? transaction = null;
        if (_dbContext.Database.IsRelational())
        {
            transaction = await _dbContext.Database.BeginTransactionAsync(cancellationToken);
            await AcquireLockAsync($"seller-due-day:{sellerUserId}", cancellationToken);
        }

        try
        {
            var subscription = await _dbContext.SellerSubscriptions
                .SingleOrDefaultAsync(x => x.SellerUserId == sellerUserId, cancellationToken);

            if (subscription is null)
            {
                return new SellerSubscriptionDueDayUpdateResultDto
                {
                    Outcome = SellerDueDayUpdateOutcome.SubscriptionNotFound,
                    PreferredDueDay = preferredDueDay
                };
            }

            // A cobrança em aberto mais antiga é a que a régua cobra: é ela que
            // precisa acompanhar o novo dia quando ainda não venceu.
            var openCharge = await _dbContext.SellerSubscriptionCharges
                .Where(x => x.SellerUserId == sellerUserId
                            && x.Status != SellerSubscriptionChargeStatus.Paid
                            && x.Status != SellerSubscriptionChargeStatus.Cancelled)
                .OrderBy(x => x.DueDateUtc)
                .FirstOrDefaultAsync(cancellationToken);

            if (openCharge is { Status: SellerSubscriptionChargeStatus.Pending, GatewayPaymentId: not null })
            {
                // Existe pagamento iniciado no gateway: mover o vencimento agora
                // conflitaria com o que o Mercado Pago está processando.
                return new SellerSubscriptionDueDayUpdateResultDto
                {
                    Outcome = SellerDueDayUpdateOutcome.PaymentInProgress,
                    PreferredDueDay = subscription.PreferredDueDay ?? preferredDueDay
                };
            }

            var now = DateTime.UtcNow;
            var todayLocal = SaoPauloCalendar.GetLocalDate(now);
            var previousDueDateUtc = openCharge?.DueDateUtc;
            var chargeMoved = false;

            subscription.PreferredDueDay = preferredDueDay;

            if (openCharge is not null
                && SaoPauloCalendar.GetLocalDate(openCharge.DueDateUtc) >= todayLocal)
            {
                var newDueLocal = SubscriptionBillingCalculator.CalculateDueDayLocalDate(todayLocal, preferredDueDay);
                var newDueUtc = SaoPauloCalendar.StartOfDayUtc(newDueLocal);

                if (newDueUtc != openCharge.DueDateUtc)
                {
                    openCharge.DueDateUtc = newDueUtc;
                    openCharge.BillingPeriodStartUtc = newDueUtc;
                    openCharge.BillingPeriodEndUtc = SubscriptionBillingCalculator.CalculatePeriodEndUtc(
                        newDueUtc,
                        openCharge.BillingPeriod);
                    openCharge.ConcurrencyStamp = Guid.CreateVersion7();
                    chargeMoved = true;
                }
            }

            // O vencimento exibido segue a preferência mesmo sem cobrança aberta para mover:
            // só uma fatura já vencida fica onde está ("futura move, vencida fica").
            // Quando a cobrança foi movida acima, este valor já é o novo.
            var displayDueUtc = openCharge?.DueDateUtc ?? subscription.NextBillingDateUtc;

            if (SaoPauloCalendar.GetLocalDate(displayDueUtc) >= todayLocal)
            {
                displayDueUtc = SaoPauloCalendar.StartOfDayUtc(
                    SubscriptionBillingCalculator.CalculateDueDayLocalDate(todayLocal, preferredDueDay));
            }

            if (openCharge is null || displayDueUtc != previousDueDateUtc)
            {
                var status = await _dbContext.SellerSubscriptionStatuses
                    .SingleOrDefaultAsync(x => x.SellerUserId == sellerUserId, cancellationToken);

                if (status is not null)
                {
                    status.NextDueDateUtc = displayDueUtc;
                }

                subscription.NextBillingDateUtc = displayDueUtc;
            }

            await _dbContext.AuditLogs.AddAsync(new AuditLog
            {
                UserId = sellerUserId,
                Event = "SellerSubscriptionDueDayUpdated",
                Entity = nameof(SellerSubscription),
                EntityId = subscription.Id,
                Description = chargeMoved
                    ? $"Preferred due day changed to {preferredDueDay}; open charge moved from {previousDueDateUtc:O} to {openCharge!.DueDateUtc:O}."
                    : $"Preferred due day changed to {preferredDueDay}; no open charge was moved.",
                IpAddress = ipAddress
            }, cancellationToken);

            try
            {
                await _efUnitOfWork.SaveChangesAsync(cancellationToken);

                if (transaction is not null)
                {
                    await transaction.CommitAsync(cancellationToken);
                }
            }
            catch (DbUpdateConcurrencyException)
            {
                if (transaction is not null)
                {
                    await transaction.RollbackAsync(cancellationToken);
                }

                _dbContext.ChangeTracker.Clear();
                return new SellerSubscriptionDueDayUpdateResultDto
                {
                    Outcome = SellerDueDayUpdateOutcome.PaymentInProgress,
                    PreferredDueDay = preferredDueDay
                };
            }

            return new SellerSubscriptionDueDayUpdateResultDto
            {
                Outcome = SellerDueDayUpdateOutcome.Updated,
                PreferredDueDay = preferredDueDay,
                MovedChargeId = chargeMoved ? openCharge!.Id : null,
                PreviousDueDateUtc = chargeMoved ? previousDueDateUtc : null,
                DueDateUtc = openCharge?.DueDateUtc
            };
        }
        finally
        {
            if (transaction is not null)
            {
                await transaction.DisposeAsync();
            }
        }
    }

    public async Task<IReadOnlyList<SellerSubscriptionChargeHistoryItemDto>> ListMyChargeHistoryAsync(
        Guid sellerUserId,
        CancellationToken cancellationToken = default)
    {
        var gatewayCharges = await _dbContext.SellerSubscriptionChargeHistories
            .AsNoTracking()
            .Where(x => x.SellerUserId == sellerUserId)
            .Select(x => new SellerSubscriptionChargeHistoryItemDto
            {
                GatewayChargeId = x.GatewayChargeId,
                GatewayStatus = x.GatewayStatus,
                BillingStatus = x.BillingStatus,
                DueDateUtc = x.DueDateUtc,
                BillingPeriodStartUtc = x.BillingPeriodStartUtc,
                BillingPeriodEndUtc = x.BillingPeriodEndUtc,
                PaidAtUtc = x.PaidAtUtc,
                Amount = x.Amount,
                ExternalReference = x.ExternalReference,
                CreatedAtUtc = x.CreatedAtUtc,
                IsGatewayPending = false
            })
            .ToListAsync(cancellationToken);

        // "Vencida" é um dia local de São Paulo: às 21h do próprio dia do vencimento
        // a cobrança ainda não está atrasada, mesmo que o instante UTC já tenha passado.
        var todayLocal = SaoPauloCalendar.GetLocalDate(DateTime.UtcNow);
        var localCharges = await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .Where(x => x.SellerUserId == sellerUserId)
            .Select(x => new
            {
                x.Id,
                x.Status,
                x.DueDateUtc,
                x.BillingPeriodStartUtc,
                x.BillingPeriodEndUtc,
                x.PaidAtUtc,
                x.Amount,
                x.GatewayPaymentId,
                x.GatewayStatus,
                x.CreatedAtUtc
            })
            .ToListAsync(cancellationToken);

        // O reconciler grava a cobrança paga também em SellerSubscriptionChargeHistories.
        // Deduplicar por GatewayChargeId evita a mesma cobrança aparecer duas vezes.
        var knownGatewayIds = new HashSet<string>(
            gatewayCharges.Select(x => x.GatewayChargeId),
            StringComparer.Ordinal);

        var localItems = localCharges
            .Where(x => string.IsNullOrWhiteSpace(x.GatewayPaymentId) || !knownGatewayIds.Contains(x.GatewayPaymentId))
            .Select(x => new SellerSubscriptionChargeHistoryItemDto
            {
                // Sem pagamento no gateway a linha ainda não tem id externo; o id local
                // mantém a chave estável para o track do frontend.
                GatewayChargeId = string.IsNullOrWhiteSpace(x.GatewayPaymentId) ? "charge:" + x.Id : x.GatewayPaymentId,
                GatewayStatus = x.GatewayStatus ?? x.Status switch
                {
                    SellerSubscriptionChargeStatus.Paid => "approved",
                    SellerSubscriptionChargeStatus.Cancelled => "cancelled",
                    _ => "awaiting_gateway"
                },
                // Cobrança cancelada (por exemplo, substituída por um upgrade) não é
                // dívida: não deve ser exibida como vencida.
                BillingStatus = x.Status is SellerSubscriptionChargeStatus.Paid or SellerSubscriptionChargeStatus.Cancelled
                    ? SellerSubscriptionBillingStatus.Active
                    : SaoPauloCalendar.GetLocalDate(x.DueDateUtc) < todayLocal
                        ? SellerSubscriptionBillingStatus.Overdue
                        : SellerSubscriptionBillingStatus.Active,
                DueDateUtc = x.DueDateUtc,
                BillingPeriodStartUtc = x.BillingPeriodStartUtc,
                BillingPeriodEndUtc = x.BillingPeriodEndUtc,
                PaidAtUtc = x.PaidAtUtc,
                Amount = x.Amount,
                CreatedAtUtc = x.CreatedAtUtc,
                // Cobrança cancelada também não está "aguardando gateway": não há
                // pagamento a ser concluído e o frontend não deve exibir ação.
                IsGatewayPending = string.IsNullOrWhiteSpace(x.GatewayPaymentId)
                    && x.Status != SellerSubscriptionChargeStatus.Cancelled
            })
            .ToList();

        return gatewayCharges
            .Concat(localItems)
            .OrderByDescending(x => x.DueDateUtc)
            .ThenByDescending(x => x.CreatedAtUtc)
            .ThenByDescending(x => x.GatewayChargeId, StringComparer.Ordinal)
            .ToList();
    }

    private async Task AddPendingChargeAsync(
        SellerSubscription subscription,
        Plan plan,
        SubscriptionBillingPeriod billingPeriod,
        DateTime dueDateUtc,
        string idempotencyKey,
        Guid sellerUserId,
        Guid storeId,
        CancellationToken cancellationToken)
    {
        var alreadyExists = await _dbContext.SellerSubscriptionCharges
            .AsNoTracking()
            .AnyAsync(x => x.IdempotencyKey == idempotencyKey, cancellationToken);

        if (alreadyExists)
        {
            return;
        }

        await _dbContext.SellerSubscriptionCharges.AddAsync(new SellerSubscriptionCharge
        {
            SellerUserId = sellerUserId,
            StoreId = storeId,
            SubscriptionId = subscription.Id,
            PlanId = plan.Id,
            PlanNameSnapshot = plan.Name,
            Amount = plan.GetAmountFor(billingPeriod),
            BillingPeriod = billingPeriod,
            Status = SellerSubscriptionChargeStatus.AwaitingGateway,
            DueDateUtc = dueDateUtc,
            BillingPeriodStartUtc = dueDateUtc,
            BillingPeriodEndUtc = SubscriptionBillingCalculator.CalculatePeriodEndUtc(dueDateUtc, billingPeriod),
            IdempotencyKey = idempotencyKey
        }, cancellationToken);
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

    private static void ApplyPlanSnapshot(
        SellerSubscription subscription,
        Plan plan,
        SubscriptionBillingPeriod billingPeriod,
        DateTime startUtc,
        DateTime nowUtc,
        DateTime nextBillingDateUtc,
        bool grantTrial)
    {
        subscription.PlanId = plan.Id;
        subscription.PlanName = plan.Name;
        subscription.PlanDescriptionSnapshot = plan.Description;
        subscription.PlanAmount = plan.GetAmountFor(billingPeriod);
        subscription.BillingPeriod = billingPeriod;
        subscription.TrialDaysSnapshot = plan.TrialDays;
        subscription.AnnualDiscountPercentSnapshot = plan.AnnualDiscountPercent;
        subscription.PlanLevelSnapshot = plan.Level;
        subscription.Status = SellerSubscriptionBillingStatus.Active;
        subscription.StartDateUtc = startUtc;
        subscription.TrialEndsAtUtc = grantTrial && plan.TrialDays > 0
            ? startUtc.AddDays(plan.TrialDays)
            : null;
        subscription.NextBillingDateUtc = nextBillingDateUtc;
        subscription.EndDateUtc = null;
    }

    private static ContractSellerSubscriptionResponseDto MapContractResponse(SellerSubscription subscription)
        => new()
        {
            SubscriptionId = subscription.Id,
            StoreId = subscription.StoreId,
            SellerUserId = subscription.SellerUserId,
            PlanName = subscription.PlanName,
            PlanDescription = subscription.PlanDescriptionSnapshot,
            PlanAmount = subscription.PlanAmount,
            BillingPeriod = subscription.BillingPeriod,
            Status = subscription.Status,
            StartDateUtc = subscription.StartDateUtc,
            TrialEndsAtUtc = subscription.TrialEndsAtUtc,
            NextBillingDateUtc = subscription.NextBillingDateUtc,
            GatewayCustomerId = subscription.GatewayCustomerId,
            GatewaySubscriptionId = subscription.GatewaySubscriptionId,
            AwaitingGateway = true
        };

    private static string BuildLastChargeStatus(
        SellerSubscriptionBillingStatus billingStatus,
        bool isTrialActive,
        bool hasGatewaySubscription,
        bool hasPaidCharge,
        CurrentSubscriptionChargeDto? currentCharge)
    {
        // Nunca reportar pagamento quando a loja esta apenas no periodo gratuito.
        if (isTrialActive)
        {
            return "Periodo gratuito";
        }

        if (currentCharge is not null)
        {
            // O rotulo da cobranca corrente ja descreve o estado real
            // (PIX aguardando, em analise, recusado, vencido).
            return currentCharge.StatusLabel;
        }

        return billingStatus switch
        {
            SellerSubscriptionBillingStatus.Blocked => "Bloqueado",
            SellerSubscriptionBillingStatus.Overdue => "Vencido",
            _ when hasGatewaySubscription || hasPaidCharge => "Pago",
            _ => "Aguardando pagamento"
        };
    }

    /// <summary>
    /// Calcula a primeira cobrança sem confiar no cliente. O trial começa no
    /// início da assinatura local e não é estendido por contratações tardias:
    /// se o período já venceu, a primeira cobrança vence imediatamente.
    /// </summary>
    internal static DateTime CalculateFirstDueDateUtc(int trialDays, DateTime trialStartUtc, DateTime nowUtc)
        => SubscriptionBillingCalculator.CalculateFirstChargeDueUtc(trialDays, trialStartUtc, nowUtc);

    private static string BuildRegularizationMessage(
        SellerSubscriptionBillingStatus billingStatus,
        DateTime nextDueDateUtc,
        bool isTrialActive,
        bool isDueSoon,
        DateTime? trialEndsAtUtc,
        CurrentSubscriptionChargeDto? currentCharge,
        bool storeBlocked)
    {
        if (isTrialActive)
        {
            var trialEndLabel = trialEndsAtUtc.HasValue ? FormatDate(trialEndsAtUtc.Value) : "em breve";

            return $"Período gratuito ativo até {trialEndLabel}. A primeira cobrança vence em {FormatDate(nextDueDateUtc)}.";
        }

        if (currentCharge is not null)
        {
            // Mesma regra do rótulo de status: o vencimento é um dia local de São Paulo.
            var isDueDatePast = SaoPauloCalendar.GetLocalDate(currentCharge.DueDateUtc)
                < SaoPauloCalendar.GetLocalDate(DateTime.UtcNow);

            return currentCharge.Status switch
            {
                SellerSubscriptionChargeStatus.Pending when IsPixCharge(currentCharge) =>
                    $"PIX gerado para a cobrança de {FormatAmount(currentCharge.Amount)}. " +
                    "O pagamento é confirmado automaticamente.",
                SellerSubscriptionChargeStatus.Pending =>
                    $"Pagamento de {FormatAmount(currentCharge.Amount)} em análise pelo Mercado Pago.",
                SellerSubscriptionChargeStatus.Failed when isDueDatePast =>
                    $"O pagamento da cobrança vencida em {FormatDate(currentCharge.DueDateUtc)} foi recusado. " +
                    "Pague com PIX ou cartão para evitar o bloqueio da loja.",
                SellerSubscriptionChargeStatus.Failed =>
                    $"O último pagamento foi recusado. Tente novamente com PIX ou cartão até {FormatDate(currentCharge.DueDateUtc)}.",
                _ when isDueDatePast =>
                    $"Cobrança de {FormatAmount(currentCharge.Amount)} vencida desde {FormatDate(currentCharge.DueDateUtc)}. " +
                    "Pague com PIX ou cartão para regularizar a assinatura.",
                _ =>
                    $"Cobrança de {FormatAmount(currentCharge.Amount)} vence em {FormatDate(currentCharge.DueDateUtc)}. " +
                    "Pague com PIX ou cartão."
            };
        }

        if (storeBlocked || billingStatus == SellerSubscriptionBillingStatus.Blocked)
        {
            return $"Assinatura bloqueada. Regularize o pagamento vencido em {FormatDate(nextDueDateUtc)} para reativar a loja.";
        }

        if (billingStatus == SellerSubscriptionBillingStatus.Overdue)
        {
            return $"Assinatura em atraso desde {FormatDate(nextDueDateUtc)}. Regularize para evitar bloqueio.";
        }

        if (isDueSoon)
        {
            return $"Sua assinatura vence em {FormatDate(nextDueDateUtc)}. Pague com PIX ou cartão para manter a loja ativa.";
        }

        return billingStatus switch
        {
            SellerSubscriptionBillingStatus.Active => $"Assinatura ativa. Próximo vencimento em {FormatDate(nextDueDateUtc)}.",
            _ => "Verifique sua assinatura com o suporte."
        };
    }

    private static bool IsPixCharge(CurrentSubscriptionChargeDto charge) =>
        string.Equals(charge.GatewayPaymentMethodId, "pix", StringComparison.OrdinalIgnoreCase)
        || string.Equals(charge.GatewayPaymentTypeId, "bank_transfer", StringComparison.OrdinalIgnoreCase);

    private static string FormatDate(DateTime utc)
        => SaoPauloCalendar.GetLocalDate(utc).ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture);

    private static string FormatAmount(decimal amount)
        => amount.ToString("C", System.Globalization.CultureInfo.GetCultureInfo("pt-BR"));

    private async Task<int> ResolveDueSoonDaysAsync(CancellationToken cancellationToken)
    {
        try
        {
            var raw = await _systemParameterService.GetValueAsync(DueSoonDaysParameterKey, cancellationToken);

            return int.TryParse(raw, out var days) && days >= 0 ? days : DefaultDueSoonDays;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return DefaultDueSoonDays;
        }
    }
}
