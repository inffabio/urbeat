using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Testcontainers.PostgreSql;
using Urbeat.Application.DTOs;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;
using Xunit.Abstractions;

namespace Urbeat.IntegrationTests.Relational;

/// <summary>
/// O PostgreSQL impõe as garantias que o InMemory não simula: o lock por plano serializa duas
/// edições concorrentes e o token de concorrência da cobrança detecta o webhook que mudou o
/// estado entre a leitura e a gravação. Sem Docker os testes são ignorados.
/// </summary>
public sealed class PlanRepricingRelationalTests
{
    private readonly ITestOutputHelper _output;

    public PlanRepricingRelationalTests(ITestOutputHelper output)
    {
        _output = output;
    }

    [Fact]
    public async Task ConcurrentPriceEdits_ShouldSerializeInsteadOfLosingOne()
    {
        var container = await StartPostgresOrSkipAsync();
        if (container is null) return;

        try
        {
            var options = CreateOptions(container);
            var seed = await SeedAsync(options);

            await Task.WhenAll(
                UpdatePriceAsync(options, seed.PlanId, 29.90m),
                UpdatePriceAsync(options, seed.PlanId, 39.90m));

            await using var verify = new ApplicationDbContext(options);
            var plan = await verify.Plans.SingleAsync(x => x.Id == seed.PlanId);
            new[] { 29.90m, 39.90m }.Should().Contain(plan.Amount);

            var subscription = await verify.SellerSubscriptions.SingleAsync(x => x.StoreId == seed.StoreId);
            subscription.PlanAmount.Should().Be(plan.Amount);

            var charge = await verify.SellerSubscriptionCharges.SingleAsync(x => x.SubscriptionId == subscription.Id);
            charge.Amount.Should().Be(plan.Amount);

            // Serializadas pelo advisory lock, a segunda edição lê o valor gravado pela primeira:
            // o encadeamento Previous -> New fecha do preço inicial ao final sem dois passos
            // partindo do mesmo ponto (que é como um update perdido apareceria). A ordem por
            // timestamp pode empatar, então a cadeia é reconstruída pelos valores.
            var changes = await verify.SellerSubscriptionChanges
                .Where(x => x.SubscriptionId == subscription.Id
                            && x.Reason == PlanService.SubscriptionRepricingChangeReason)
                .ToListAsync();
            changes.Should().HaveCount(2);

            var first = changes.Single(x => x.PreviousPlanAmount == 19.90m);
            var second = changes.Single(x => x.PreviousPlanAmount == first.NewPlanAmount);
            new[] { 29.90m, 39.90m }.Should().Contain(first.NewPlanAmount);
            second.NewPlanAmount.Should().Be(plan.Amount);
        }
        finally
        {
            await container.DisposeAsync();
        }
    }

    [Fact]
    public async Task PriceEdit_WhenChargeLeavesAwaitingGatewayDuringTheSave_ShouldRetryAndPreserveThePaidCharge()
    {
        var container = await StartPostgresOrSkipAsync();
        if (container is null) return;

        try
        {
            var options = CreateOptions(container);
            var seed = await SeedAsync(options);

            // Simula o webhook vencendo a corrida: entre a leitura do serviço e a gravação, outro
            // processo move a cobrança para `Pending` com o pagamento criado e gira o token.
            var interceptor = new MoveChargeToPendingOnFirstSave(seed.ChargeId, options);

            PlanResponseDto? result;
            await using (var context = CreateContext(options, interceptor))
            {
                var service = new PlanService(context, new EfUnitOfWork(context));
                result = await service.UpdateAsync(
                    seed.PlanId,
                    new UpdatePlanRequestDto
                    {
                        Name = seed.PlanName,
                        MonthlyAmount = 29.90m,
                        Description = "Base"
                    },
                    seed.AdminUserId);
            }

            result.Should().NotBeNull();
            interceptor.Touched.Should().BeTrue();

            await using var verify = new ApplicationDbContext(options);
            var plan = await verify.Plans.SingleAsync(x => x.Id == seed.PlanId);
            plan.Amount.Should().Be(29.90m);

            var subscription = await verify.SellerSubscriptions.SingleAsync(x => x.StoreId == seed.StoreId);
            subscription.PlanAmount.Should().Be(29.90m);

            // A cobrança que já foi para o gateway mantém o valor enviado: reprecificá-la faria a
            // confirmação do pagamento divergir do que foi cobrado.
            var charge = await verify.SellerSubscriptionCharges.SingleAsync(x => x.Id == seed.ChargeId);
            charge.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
            charge.GatewayPaymentId.Should().Be("mp-race");
            charge.Amount.Should().Be(19.90m);

            // A retentativa refaz a transação inteira: um único histórico e uma única auditoria.
            (await verify.SellerSubscriptionChanges.CountAsync(x => x.SubscriptionId == subscription.Id))
                .Should().Be(1);
            (await verify.AuditLogs.CountAsync(x => x.Event == PlanService.PlanPriceUpdatedAuditEvent
                                                     && x.EntityId == seed.PlanId))
                .Should().Be(1);
        }
        finally
        {
            await container.DisposeAsync();
        }
    }

    private static DbContextOptions<ApplicationDbContext> CreateOptions(PostgreSqlContainer container)
        => new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql(container.GetConnectionString())
            .Options;

    private static ApplicationDbContext CreateContext(
        DbContextOptions<ApplicationDbContext> options,
        IInterceptor? interceptor = null)
    {
        if (interceptor is null)
        {
            return new ApplicationDbContext(options);
        }

        var builder = new DbContextOptionsBuilder<ApplicationDbContext>(options).AddInterceptors(interceptor);
        return new ApplicationDbContext(builder.Options);
    }

    private static async Task<PlanResponseDto?> UpdatePriceAsync(
        DbContextOptions<ApplicationDbContext> options,
        Guid planId,
        decimal amount)
    {
        await using var context = new ApplicationDbContext(options);
        var service = new PlanService(context, new EfUnitOfWork(context));
        return await service.UpdateAsync(
            planId,
            new UpdatePlanRequestDto
            {
                Name = "Plano Base",
                MonthlyAmount = amount,
                Description = "Base"
            },
            Guid.NewGuid());
    }

    private static async Task<(Guid StoreId, Guid PlanId, Guid ChargeId, string PlanName, Guid AdminUserId)> SeedAsync(
        DbContextOptions<ApplicationDbContext> options)
    {
        await using var setup = new ApplicationDbContext(options);
        await setup.Database.EnsureCreatedAsync();

        var sellerUserId = Guid.NewGuid();
        var planName = $"Plano Base {Guid.NewGuid():N}";

        var plan = new Plan
        {
            Name = planName,
            Amount = 19.90m,
            Description = "Base",
            IsActive = true,
            Level = 1,
            MonthlyEnabled = true
        };
        setup.Plans.Add(plan);

        var store = new Store
        {
            OwnerUserId = sellerUserId,
            Name = "Loja Reprecificação",
            Slug = $"loja-reprecificacao-{sellerUserId:N}",
            PhoneNumber = "11999999999"
        };
        setup.Stores.Add(store);

        var subscription = new SellerSubscription
        {
            StoreId = store.Id,
            SellerUserId = sellerUserId,
            PlanId = plan.Id,
            PlanName = planName,
            PlanAmount = 19.90m,
            PlanLevelSnapshot = 1,
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            Status = SellerSubscriptionBillingStatus.Active,
            StartDateUtc = DateTime.UtcNow.AddDays(-30),
            NextBillingDateUtc = DateTime.UtcNow.AddDays(2)
        };
        setup.SellerSubscriptions.Add(subscription);

        var charge = new SellerSubscriptionCharge
        {
            SellerUserId = sellerUserId,
            StoreId = store.Id,
            SubscriptionId = subscription.Id,
            PlanId = plan.Id,
            PlanNameSnapshot = planName,
            Amount = 19.90m,
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            Status = SellerSubscriptionChargeStatus.AwaitingGateway,
            DueDateUtc = DateTime.UtcNow.AddDays(2),
            BillingPeriodStartUtc = DateTime.UtcNow.AddDays(-28),
            BillingPeriodEndUtc = DateTime.UtcNow.AddDays(2),
            IdempotencyKey = $"subscription:{subscription.Id}:cycle:seed"
        };
        setup.SellerSubscriptionCharges.Add(charge);

        await setup.SaveChangesAsync();

        return (store.Id, plan.Id, charge.Id, planName, Guid.NewGuid());
    }

    private async Task<PostgreSqlContainer?> StartPostgresOrSkipAsync()
    {
        PostgreSqlContainer? container = null;

        try
        {
            container = new PostgreSqlBuilder()
                .WithImage("postgres:16-alpine")
                .WithDatabase("urbeat")
                .WithUsername("postgres")
                .WithPassword("postgres")
                .Build();

            await container.StartAsync();
            return container;
        }
        catch (Exception exception)
        {
            if (container is not null)
            {
                await container.DisposeAsync();
            }

            _output.WriteLine($"SKIPPED (Docker unavailable): {exception.Message}");
            return null;
        }
    }

    /// <summary>
    /// Antes do primeiro `SaveChanges` do serviço, executa por fora da transação a transição que o
    /// webhook faria: a cobrança vira `Pending` com pagamento criado e o token de concorrência
    /// muda. A gravação do serviço, ainda com o token antigo, tem de conflitar e ser retentada.
    /// </summary>
    private sealed class MoveChargeToPendingOnFirstSave : SaveChangesInterceptor
    {
        private readonly Guid _chargeId;
        private readonly DbContextOptions<ApplicationDbContext> _options;

        public MoveChargeToPendingOnFirstSave(Guid chargeId, DbContextOptions<ApplicationDbContext> options)
        {
            _chargeId = chargeId;
            _options = options;
        }

        public bool Touched { get; private set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData,
            InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (!Touched)
            {
                Touched = true;

                await using var side = new ApplicationDbContext(_options);
                await side.Database.ExecuteSqlRawAsync(
                    """
                    UPDATE "SellerSubscriptionCharges"
                       SET "Status" = {0},
                           "Gateway" = 'MercadoPago',
                           "GatewayPaymentId" = 'mp-race',
                           "ConcurrencyStamp" = gen_random_uuid()
                     WHERE "Id" = {1}
                    """,
                    new object[] { (int)SellerSubscriptionChargeStatus.Pending, _chargeId },
                    cancellationToken);
            }

            return await base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }
}
