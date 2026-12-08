using FluentAssertions;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Moq;
using Testcontainers.PostgreSql;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;
using Xunit.Abstractions;

namespace Urbeat.IntegrationTests.Relational;

/// <summary>Verifies order-code allocation against PostgreSQL's real transaction and upsert semantics.</summary>
public sealed class OrderCodeConcurrencyRelationalTests
{
    private readonly ITestOutputHelper _output;

    public OrderCodeConcurrencyRelationalTests(ITestOutputHelper output) => _output = output;

    [Fact]
    public async Task Migration_ShouldBackfillHighestValidCodeWithoutRenumberingHistoricalOrders()
    {
        var postgres = await StartPostgresOrSkipAsync();
        if (postgres is null) return;
        await using var container = postgres;

        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql(container.GetConnectionString())
            .Options;
        await using (var setup = new ApplicationDbContext(options))
        {
            await setup.Database.MigrateAsync("20261202020128_AddSellerSubscriptionChargeIsSandbox");

            var sellerId = Guid.NewGuid();
            setup.Users.Add(new IdentityUser<Guid>
            {
                Id = sellerId,
                UserName = $"order-code-migration-{sellerId:N}",
                Email = $"order-code-migration-{sellerId:N}@urbeat.local"
            });
            var store = new Store
            {
                OwnerUserId = sellerId,
                Name = "Loja Histórica",
                Slug = $"order-code-history-{sellerId:N}",
                PhoneNumber = "11999999999"
            };
            setup.Stores.Add(store);
            await setup.SaveChangesAsync();

            setup.Orders.AddRange(
                LegacyOrder(store.Id, sellerId, "000009B"),
                LegacyOrder(store.Id, sellerId, "000100A"),
                LegacyOrder(store.Id, sellerId, "pedido-antigo"));
            await setup.SaveChangesAsync();
            await setup.Database.MigrateAsync();

            var historical = await setup.Orders.AsNoTracking().Where(x => x.StoreId == store.Id)
                .OrderBy(x => x.Code).Select(x => x.Code).ToListAsync();
            historical.Should().BeEquivalentTo("000009B", "000100A", "pedido-antigo");
            (await setup.StoreOrderCodeCounters.AsNoTracking().SingleAsync(x => x.StoreId == store.Id))
                .LastSequence.Should().Be(1_000_008);
        }
    }

    [Fact]
    public async Task ConfirmAsync_ConcurrentOrdersForSameStore_ShouldAllocateUniqueSequentialCodes()
    {
        var postgres = await StartPostgresOrSkipAsync();
        if (postgres is null) return;
        await using var container = postgres;

        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql(container.GetConnectionString())
            .Options;
        var sellerId = Guid.NewGuid();
        var storeId = Guid.Empty;
        var productId = Guid.Empty;
        const int orderCount = 16;

        await using (var setup = new ApplicationDbContext(options))
        {
            await setup.Database.EnsureCreatedAsync();
            setup.Users.Add(new IdentityUser<Guid>
            {
                Id = sellerId,
                UserName = $"order-code-seller-{sellerId:N}",
                Email = $"order-code-seller-{sellerId:N}@urbeat.local"
            });
            var store = new Store
            {
                OwnerUserId = sellerId,
                Name = "Loja de Teste",
                Slug = $"order-code-{storeId:N}",
                PhoneNumber = "11999999999",
                IsOpen = true,
                IsSubscriptionBlocked = false
            };
            setup.Stores.Add(store);
            var product = new Product
            {
                StoreId = store.Id,
                CategoryId = Guid.NewGuid(),
                Name = "Pizza",
                Price = 40m,
                SaleMode = "single",
                IsAvailable = true
            };
            setup.Products.Add(product);
            setup.StoreAddresses.Add(new StoreAddress
            {
                StoreId = store.Id,
                ZipCode = "01001000",
                Street = "Rua da Loja",
                Number = "42",
                Neighborhood = "Centro",
                City = "Sao Paulo",
                State = "SP"
            });

            for (var i = 0; i < orderCount; i++)
            {
                var customerId = Guid.NewGuid();
                setup.Users.Add(new IdentityUser<Guid>
                {
                    Id = customerId,
                    UserName = $"order-code-customer-{customerId:N}",
                    Email = $"order-code-customer-{customerId:N}@urbeat.local"
                });
            }

            await setup.SaveChangesAsync();
            storeId = store.Id;
            productId = product.Id;
        }

        var customerIds = await ReadCustomerIdsAsync(options, sellerId);
        customerIds.Should().HaveCount(orderCount);
        var responses = await Task.WhenAll(customerIds.Select(customerId => ConfirmAsync(options, customerId, storeId, productId)));

        responses.All(x => x.Confirmation is not null).Should().BeTrue();
        var codes = responses.Select(x => x.Confirmation!.Code).Order().ToArray();
        codes.Should().Equal(Enumerable.Range(1, orderCount).Select(x => $"{x:000000}A").Order());

        await using var verify = new ApplicationDbContext(options);
        var persisted = await verify.Orders.AsNoTracking().Where(x => x.StoreId == storeId).Select(x => x.Code).Order().ToListAsync();
        persisted.Should().Equal(codes);
        (await verify.StoreOrderCodeCounters.AsNoTracking().SingleAsync(x => x.StoreId == storeId))
            .LastSequence.Should().Be(orderCount);

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => ConfirmAsync(options, customerIds[0], storeId, productId, failSave: true));
        (await verify.StoreOrderCodeCounters.AsNoTracking().SingleAsync(x => x.StoreId == storeId))
            .LastSequence.Should().Be(orderCount, "a failed checkout must roll back its allocated sequence");
        (await verify.Orders.CountAsync(x => x.StoreId == storeId)).Should().Be(orderCount);

        await verify.Database.ExecuteSqlInterpolatedAsync(
            $"UPDATE \"StoreOrderCodeCounters\" SET \"LastSequence\" = {25_999_974} WHERE \"StoreId\" = {storeId}");

        var exhausted = await Assert.ThrowsAsync<InvalidOperationException>(
            () => ConfirmAsync(options, customerIds[0], storeId, productId));
        exhausted.Message.Should().Contain("exhausted");
        (await verify.Orders.CountAsync(x => x.StoreId == storeId)).Should().Be(orderCount);
    }

    private static Order LegacyOrder(Guid storeId, Guid customerId, string code) => new()
    {
        StoreId = storeId,
        CustomerUserId = customerId,
        Code = code,
        FulfillmentType = FulfillmentType.PickUp,
        PaymentMethod = PaymentMethod.CashOnDelivery,
        Status = OrderStatus.Created,
        Subtotal = 1m,
        Total = 1m,
        StatusVersion = 1
    };

    private static async Task<Guid[]> ReadCustomerIdsAsync(DbContextOptions<ApplicationDbContext> options, Guid sellerId)
    {
        await using var context = new ApplicationDbContext(options);
        return await context.Users.AsNoTracking()
            .Where(x => x.Id != sellerId)
            .Select(x => x.Id)
            .ToArrayAsync();
    }

    private static async Task<CheckoutResultDto> ConfirmAsync(
        DbContextOptions<ApplicationDbContext> options,
        Guid customerId,
        Guid storeId,
        Guid productId,
        bool failSave = false)
    {
        await using var context = new ApplicationDbContext(options);
        var unitOfWork = Mock.Of<IEfUnitOfWork>();
        if (failSave)
        {
            var failingUnitOfWork = new Mock<IEfUnitOfWork>();
            failingUnitOfWork
                .Setup(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()))
                .ThrowsAsync(new InvalidOperationException("Simulated persistence failure."));
            unitOfWork = failingUnitOfWork.Object;
        }

        var userManager = new UserManager<IdentityUser<Guid>>(
            Mock.Of<IUserStore<IdentityUser<Guid>>>(), null!, null!, null!, null!, null!, null!, null!, null!);
        var service = new CheckoutService(
            context,
            unitOfWork,
            Mock.Of<INotificationService>(),
            Mock.Of<IOutboxWriter>(),
            userManager,
            new PricingService());

        return await service.ConfirmAsync(customerId, new CheckoutRequestDto
        {
            StoreId = storeId,
            FulfillmentType = FulfillmentType.PickUp,
            PaymentMethod = PaymentMethod.CashOnDelivery,
            CashWithoutChange = true,
            Items = [new CheckoutItemRequestDto { ProductId = productId, Quantity = 1 }]
        }, "127.0.0.1");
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
            if (container is not null) await container.DisposeAsync();
            _output.WriteLine($"SKIPPED (Docker unavailable): {exception.Message}");
            return null;
        }
    }
}
