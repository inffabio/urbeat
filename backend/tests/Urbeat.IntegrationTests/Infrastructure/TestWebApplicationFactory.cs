using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services;
using Urbeat.Infrastructure.Services.WhatsApp;
using Hangfire;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Urbeat.IntegrationTests.Infrastructure;

public sealed class TestWebApplicationFactory : WebApplicationFactory<Program>
{
    private readonly string _databaseName = $"urbeat-tests-{Guid.NewGuid()}";
    private readonly bool _adminRecoveryEnabled;
    private readonly string? _adminRecoveryKey;
    private readonly int? _passwordRecoveryPermitLimit;
    private readonly bool _useFakeEmail;
    private readonly int? _adminStoreContextPermitLimit;
    private readonly int? _printAgentPairPermitLimit;

    public TestWebApplicationFactory()
        : this(adminRecoveryEnabled: false, adminRecoveryKey: null)
    {
    }

    internal TestWebApplicationFactory(bool adminRecoveryEnabled, string? adminRecoveryKey)
        : this(adminRecoveryEnabled, adminRecoveryKey, passwordRecoveryPermitLimit: null, useFakeEmail: false)
    {
    }

    internal TestWebApplicationFactory(
        bool adminRecoveryEnabled,
        string? adminRecoveryKey,
        int? passwordRecoveryPermitLimit,
        bool useFakeEmail)
        : this(adminRecoveryEnabled, adminRecoveryKey, passwordRecoveryPermitLimit, useFakeEmail, adminStoreContextPermitLimit: null)
    {
    }

    internal TestWebApplicationFactory(
        bool adminRecoveryEnabled,
        string? adminRecoveryKey,
        int? passwordRecoveryPermitLimit,
        bool useFakeEmail,
        int? adminStoreContextPermitLimit)
        : this(
            adminRecoveryEnabled,
            adminRecoveryKey,
            passwordRecoveryPermitLimit,
            useFakeEmail,
            adminStoreContextPermitLimit,
            printAgentPairPermitLimit: null)
    {
    }

    internal TestWebApplicationFactory(
        bool adminRecoveryEnabled,
        string? adminRecoveryKey,
        int? passwordRecoveryPermitLimit,
        bool useFakeEmail,
        int? adminStoreContextPermitLimit,
        int? printAgentPairPermitLimit)
    {
        _adminRecoveryEnabled = adminRecoveryEnabled;
        _adminRecoveryKey = adminRecoveryKey;
        _passwordRecoveryPermitLimit = passwordRecoveryPermitLimit;
        _useFakeEmail = useFakeEmail;
        _adminStoreContextPermitLimit = adminStoreContextPermitLimit;
        _printAgentPairPermitLimit = printAgentPairPermitLimit;
    }

    /// <summary>Fake e-mail transport shared with the host when <c>useFakeEmail</c> is enabled.</summary>
    public FakeEmailService EmailService { get; } = new();

    /// <summary>
    /// Optional replacement for the Hangfire enqueue client. Tests use it to prove that a failed
    /// enqueue is surfaced to the caller instead of being reported as a delivered invitation.
    /// </summary>
    public IBackgroundJobClient? BackgroundJobClient { get; init; }

    /// <summary>
    /// Upload fake shared with the host. Deletion calls from store deletion are asserted here.
    /// </summary>
    public FakeImageUploadService ImageUploads { get; } = new();

    /// <summary>
    /// Cloudinary maintenance fake shared with the host. Tests seed <see cref="FakeCloudinaryImageCatalog.Resources"/>.
    /// </summary>
    public FakeCloudinaryImageCatalog CloudinaryCatalog { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");

        builder.ConfigureAppConfiguration((_, configurationBuilder) =>
        {
            configurationBuilder.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AsaasWebhook:Token"] = "test-asaas-token",
                ["WhatsApp:WebhookEnabled"] = "true",
                ["WhatsApp:WebhookVerifyToken"] = "test-whatsapp-verify-token",
                ["WhatsApp:AppSecret"] = "test-whatsapp-app-secret",
                ["WhatsApp:AccessToken"] = "test-whatsapp-access-token",
                ["WhatsApp:PhoneNumberId"] = "1436364406224525",
                ["WhatsApp:GraphApiVersion"] = WhatsAppOptions.DefaultGraphApiVersion,
                ["Outbox:WorkerEnabled"] = "false",
                // Dedicated, explicit test key: production has no default and fails closed without
                // a valid RolePromotionChallenge:SigningKey.
                ["RolePromotionChallenge:SigningKey"] = "urbeat-integration-tests-role-promotion-signing-key-2026",
                // Registration/promotion tests exercise many accounts from the same test client.
                ["RateLimiting:RolePromotionPermitLimit"] = "10000",
                ["RateLimiting:RolePromotionWindowSeconds"] = "1",
                // Explicitly weaker Argon2id parameters for the test process only. Production keeps
                // the strong defaults from appsettings.json (64 MiB, t=3, p=2).
                ["PasswordHashing:Argon2id:MemorySizeKb"] = "8192",
                ["PasswordHashing:Argon2id:Iterations"] = "2",
                ["PasswordHashing:Argon2id:DegreeOfParallelism"] = "1",
                // Break-glass recovery is disabled and has no key by default. Tests that exercise
                // it opt in explicitly; the key below is a test-only value.
                ["AdminRecovery:Enabled"] = _adminRecoveryEnabled ? "true" : "false",
                ["AdminRecovery:Key"] = _adminRecoveryKey ?? string.Empty,
                ["RateLimiting:AdminRecoveryPermitLimit"] = "10000",
                ["RateLimiting:AdminRecoveryWindowSeconds"] = "60",
                ["RateLimiting:PasswordRecoveryPermitLimit"] = (_passwordRecoveryPermitLimit ?? 5).ToString(),
                ["RateLimiting:PasswordRecoveryWindowSeconds"] = "300",
                // Store-context buckets are generous by default so unrelated tests never throttle;
                // the rate-limit test opts into a tiny explicit bucket.
                ["RateLimiting:AdminStoreContextPermitLimit"] = (_adminStoreContextPermitLimit ?? 10000).ToString(),
                ["RateLimiting:AdminStoreContextWindowSeconds"] = _adminStoreContextPermitLimit is null ? "1" : "60",
                // Pairing attempts are budgeted per IP; unrelated tests redeem a code or mistype one
                // occasionally and must never be throttled by that.
                ["RateLimiting:PrintAgentPairPermitLimit"] = (_printAgentPairPermitLimit ?? 10000).ToString(),
                ["RateLimiting:PrintAgentPairWindowSeconds"] = _printAgentPairPermitLimit is null ? "1" : "600"
            });
        });

        builder.ConfigureServices(services =>
        {
            services.RemoveAll<DbContextOptions<ApplicationDbContext>>();
            services.AddSingleton<IEmailTokenCache>(new Mock<IEmailTokenCache>().Object); 
            services.RemoveAll<ApplicationDbContext>(); services.RemoveAll<DbContextOptions>();
            services.RemoveAll<IDbContextOptionsConfiguration<ApplicationDbContext>>();

            services.AddDbContextPool<ApplicationDbContext>((serviceProvider, options) =>
            {
                options.UseInMemoryDatabase(_databaseName);
                // The delegated audit stamp is part of the production pipeline; the InMemory
                // harness must exercise the same behaviour.
                options.AddInterceptors(serviceProvider.GetRequiredService<Urbeat.Infrastructure.Security.AdminStoreAuditStampInterceptor>());
            });

            services.RemoveAll<IShortIdCache>();
            services.AddSingleton<IShortIdCache, InMemoryShortIdCache>();

            services.RemoveAll<IImageUploadService>();
            services.AddSingleton<IImageUploadService>(ImageUploads);

            if (_useFakeEmail)
            {
                services.RemoveAll<IEmailService>();
                services.AddSingleton<IEmailService>(EmailService);
            }

            services.RemoveAll<ICloudinaryImageCatalog>();
            services.AddSingleton<ICloudinaryImageCatalog>(CloudinaryCatalog);

            if (BackgroundJobClient is not null)
            {
                services.RemoveAll<IBackgroundJobClient>();
                services.AddSingleton(BackgroundJobClient);
            }

            services.RemoveAll(typeof(Microsoft.AspNetCore.SignalR.IHubContext<>));
            services.AddSingleton(typeof(Microsoft.AspNetCore.SignalR.IHubContext<>), typeof(RecordingHubContext<>));

            // Program.cs relies on MigrateAsync which fails on InMemory,
            // so the built-in seeders never run. Seed reference data here.
            services.AddHostedService<TestDataSeeder>();

            // Tests own outbox dispatch; a background poller would mutate the shared fixture
            // database asynchronously while assertions run.
            services.RemoveBackgroundOutboxWorker();
        });
    }

    public async Task DispatchOutboxAsync(CancellationToken cancellationToken = default)
    {
        // Drain until no message is claimable, mirroring the worker's polling loop. This matters for
        // per-order sequencing: a later event only becomes claimable once the earlier event has
        // reached a terminal state, which may take more than one dispatch pass.
        while (true)
        {
            using var scope = Services.CreateScope();
            var dispatcher = scope.ServiceProvider.GetRequiredService<IOutboxDispatcher>();

            var dispatched = 0;
            foreach (var channel in Enum.GetValues<OutboxChannel>())
            {
                dispatched += await dispatcher.DispatchBatchAsync(channel, cancellationToken);
            }

            if (dispatched == 0)
            {
                break;
            }
        }
    }
}
