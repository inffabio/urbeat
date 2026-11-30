using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Testcontainers.PostgreSql;
using Urbeat.Application.DTOs;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Identity;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Printing;
using Xunit.Abstractions;

namespace Urbeat.IntegrationTests.Relational;

/// <summary>
/// Reprint idempotency is enforced with a transaction plus a PostgreSQL advisory lock on the order —
/// machinery the InMemory provider cannot exercise, because it has neither transactions nor locks.
/// This test proves that concurrent reprints of the same failed ticket queue a single copy instead
/// of one per request. It runs against Testcontainers PostgreSQL and is skipped when Docker is
/// unavailable.
/// </summary>
public sealed class PrintAgentReprintRelationalTests
{
    private readonly ITestOutputHelper _output;

    public PrintAgentReprintRelationalTests(ITestOutputHelper output)
    {
        _output = output;
    }

    [Fact]
    public async Task ConcurrentReprints_ShouldQueueASingleCopy()
    {
        var container = await StartPostgresOrSkipAsync();
        if (container is null)
        {
            return;
        }

        try
        {
            var options = new DbContextOptionsBuilder<ApplicationDbContext>()
                .UseNpgsql(container.GetConnectionString())
                .Options;

            var sellerUserId = Guid.NewGuid();
            Guid orderId;
            long sourceCursor;

            await using (var setupContext = new ApplicationDbContext(options))
            {
                // Migrate, not EnsureCreated: this is the only place the committed migration (its
                // filtered unique index included) is executed against a real PostgreSQL, and the
                // concurrent claim below depends on the SQL that migration actually produces.
                await setupContext.Database.MigrateAsync();

                var store = new Store
                {
                    OwnerUserId = sellerUserId,
                    Name = "Loja Reimpressao",
                    Slug = "loja-reimpressao",
                    PhoneNumber = "11999999999"
                };
                setupContext.Stores.Add(store);

                var preset = new PrinterPreset
                {
                    Name = "Preset da reimpressao",
                    Manufacturer = "Generic",
                    ConnectionType = "wifi",
                    PaperWidth = "58mm",
                    CommandSet = "escpos",
                    AdapterId = "wifi-escpos",
                    Description = "Preset criado pelo teste de reimpressao."
                };
                setupContext.PrinterPresets.Add(preset);

                setupContext.StorePrinterConfigs.Add(new StorePrinterConfig
                {
                    StoreId = store.Id,
                    PrinterPresetId = preset.Id,
                    PrinterName = "Impressora do teste",
                    ConnectionType = "wifi",
                    DeliveryMode = "server-agent",
                    WifiIpAddress = "192.168.0.50",
                    WifiPort = 9100,
                    AutoPrint = true
                });

                var order = new Order
                {
                    Code = "URB-REPRINT",
                    CustomerUserId = Guid.NewGuid(),
                    StoreId = store.Id,
                    Status = OrderStatus.Preparing
                };
                setupContext.Orders.Add(order);

                var source = new OrderPrintJob
                {
                    OrderId = order.Id,
                    StoreId = store.Id,
                    SellerUserId = sellerUserId,
                    Code = order.Code,
                    AcceptanceSequence = 1,
                    AcceptedAtUtc = DateTime.UtcNow,
                    Status = OrderPrintJobStatus.Failed,
                    DeliveryChannel = PrintDeliveryChannel.ServerAgent,
                    LastError = "Sem papel na impressora"
                };
                setupContext.OrderPrintJobs.Add(source);

                await setupContext.SaveChangesAsync();

                orderId = order.Id;
                sourceCursor = source.Cursor;
            }

            var hasher = new TokenHasher();

            // Each request gets its own context, like a separate HTTP request would.
            async Task<PrintAgentReprintResult> ReprintAsync()
            {
                await using var context = new ApplicationDbContext(options);
                var service = new PrintAgentService(context, hasher, TimeProvider.System);
                return await service.ReprintAsync(sellerUserId, sourceCursor);
            }

            var results = await Task.WhenAll(ReprintAsync(), ReprintAsync(), ReprintAsync());

            results.Should().OnlyContain(result => result.Outcome == PrintAgentReprintOutcome.Queued);
            results.Select(result => result.Cursor).Distinct().Should().ContainSingle(
                "the concurrent taps must all be answered with the one copy that was queued");

            await using var verifyContext = new ApplicationDbContext(options);
            var reprints = await verifyContext.OrderPrintJobs
                .Where(job => job.OrderId == orderId && job.IsReprint)
                .ToListAsync();

            reprints.Should().ContainSingle();
            reprints[0].Status.Should().Be(OrderPrintJobStatus.Pending);
            reprints[0].Payload.Should().NotBeNull("the reprint is rendered from the settings in force now");
            reprints[0].Cursor.Should().Be(results[0].Cursor);
        }
        finally
        {
            await container.DisposeAsync();
        }
    }

    [Fact]
    public async Task ConcurrentPairingCodes_ShouldLeaveASingleLiveCode()
    {
        var container = await StartPostgresOrSkipAsync();
        if (container is null)
        {
            return;
        }

        try
        {
            var options = new DbContextOptionsBuilder<ApplicationDbContext>()
                .UseNpgsql(container.GetConnectionString())
                .Options;

            var sellerUserId = Guid.NewGuid();
            Guid storeId;

            await using (var setupContext = new ApplicationDbContext(options))
            {
                await setupContext.Database.MigrateAsync();

                var store = new Store
                {
                    OwnerUserId = sellerUserId,
                    Name = "Loja de Pareamento",
                    Slug = "loja-de-pareamento",
                    PhoneNumber = "11988887777"
                };
                setupContext.Stores.Add(store);
                await setupContext.SaveChangesAsync();

                storeId = store.Id;
            }

            var hasher = new TokenHasher();

            async Task<PrintAgentPairingCodeResponseDto?> IssueAsync()
            {
                await using var context = new ApplicationDbContext(options);
                var service = new PrintAgentService(context, hasher, TimeProvider.System);
                return await service.CreatePairingCodeAsync(sellerUserId);
            }

            var responses = await Task.WhenAll(IssueAsync(), IssueAsync(), IssueAsync());
            responses.Should().OnlyContain(response => response != null);

            await using var verifyContext = new ApplicationDbContext(options);
            var live = await verifyContext.PrintAgentPairingCodes
                .Where(code => code.StoreId == storeId && code.ConsumedAtUtc == null)
                .ToListAsync();

            // Whatever the dashboard shows is the code the phone must redeem; two live codes would
            // mean the second tap silently widened the window with a code nobody can see.
            live.Should().ContainSingle();
        }
        finally
        {
            await container.DisposeAsync();
        }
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
}
