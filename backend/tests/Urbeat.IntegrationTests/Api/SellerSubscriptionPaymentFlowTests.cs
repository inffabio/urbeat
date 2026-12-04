using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FluentAssertions;
using Hangfire;
using Hangfire.InMemory;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Urbeat.Application.DTOs;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Payments;
using Urbeat.IntegrationTests.Infrastructure;

namespace Urbeat.IntegrationTests.Api;

/// <summary>
/// Fluxo do lojista pagando a própria assinatura pelo Mercado Pago: configuração do
/// Payment Brick, PIX pendente, webhook assinado levando a cobrança a paga, abertura do
/// próximo ciclo e isolamento entre lojistas.
/// </summary>
public sealed class SellerSubscriptionPaymentFlowTests : IClassFixture<TestWebApplicationFactory>
{
    private const string SellerPassword = "SenhaForte123";
    private const string WebhookSecret = "test-mercadopago-webhook-secret";

    private readonly TestWebApplicationFactory _factory;

    public SellerSubscriptionPaymentFlowTests(TestWebApplicationFactory factory)
    {
        _factory = factory;
    }

    [Theory]
    [InlineData("Development", false, true)]
    [InlineData("Development", true, false)]
    [InlineData("Production", true, true)]
    public async Task TestPixApproval_IsNotRoutedUnlessExplicitlyEnabledForALocalTestStore(
        string environment, bool enabled, bool hasStore)
    {
        using var host = CreatePixApprovalHost(environment, enabled, hasStore ? Guid.NewGuid() : null);
        using var client = host.CreateClient(new() { AllowAutoRedirect = false });

        var response = await client.PostAsync(TestPixApprovalUrl(Guid.NewGuid()), null);

        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task TestPixApproval_RequiresLocalAdminAndDoesNotRevealChargesFromOtherStores()
    {
        var seller = await CreateSellerWithPayableChargeAsync();
        var chargeId = seller.Charge.ChargeId;
        var otherStoreId = Guid.NewGuid();
        using var host = CreatePixApprovalHost("Development", true, otherStoreId);
        using var client = host.CreateClient(new() { AllowAutoRedirect = false });
        host.Services.GetRequiredService<IWebHostEnvironment>().EnvironmentName.Should().Be("Development");
        host.Services.GetRequiredService<IConfiguration>()["Testing:SubscriptionPixApproval:StoreId"]
            .Should().Be(otherStoreId.ToString());

        var anonymous = await client.PostAsync(TestPixApprovalUrl(chargeId), null);
        anonymous.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        client.DefaultRequestHeaders.Authorization = seller.Client.DefaultRequestHeaders.Authorization;
        var sellerResponse = await client.PostAsync(TestPixApprovalUrl(chargeId), null);
        sellerResponse.StatusCode.Should().Be(HttpStatusCode.Forbidden);

        await AuthenticateTestAdminAsync(client);
        var outsideStore = await client.PostAsync(TestPixApprovalUrl(chargeId), null);
        outsideStore.StatusCode.Should().Be(HttpStatusCode.NotFound);

        using var remoteHost = CreatePixApprovalHost("Development", true, seller.StoreId, IPAddress.Parse("192.0.2.10"));
        using var remote = remoteHost.CreateClient(new() { AllowAutoRedirect = false });
        await AuthenticateTestAdminAsync(remote);
        var outsideLoopback = await remote.PostAsync(TestPixApprovalUrl(chargeId), null);
        outsideLoopback.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task TestPixApproval_AppliesLocalPixOnceAndResumesTheBlockedStore()
    {
        var seller = await CreateSellerWithPayableChargeAsync();
        var chargeId = seller.Charge.ChargeId;
        var created = await seller.Client.PostAsJsonAsync(
            $"/api/subscriptions/charges/{chargeId}/payments",
            new CreateSubscriptionChargePaymentRequestDto
            {
                PaymentMethod = SubscriptionPaymentMethod.Pix,
                PayerCpf = "12345678909"
            });
        created.EnsureSuccessStatusCode();
        var payment = (await created.Content.ReadFromJsonAsync<CreateSubscriptionChargePaymentResponseDto>())!;
        payment.IsSimulated.Should().BeTrue();

        using (var setupScope = _factory.Services.CreateScope())
        {
            var db = setupScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var store = await db.Stores.SingleAsync(x => x.Id == seller.StoreId);
            // Cenário real do atraso: a loja saiu do ar pelo bloqueio e ficou fora de operação.
            // Pagar a cobrança precisa devolvê-la à operação sem o lojista clicar em nada.
            store.IsOpen = false;
            store.IsSubscriptionBlocked = true;
            await db.SaveChangesAsync();
        }

        using var host = CreatePixApprovalHost("Development", true, seller.StoreId);
        using var client = host.CreateClient(new() { AllowAutoRedirect = false });
        await AuthenticateTestAdminAsync(client);
        client.DefaultRequestHeaders.Host = "not-local.example";
        var outsideHost = await client.PostAsync(TestPixApprovalUrl(chargeId), null);
        outsideHost.StatusCode.Should().Be(HttpStatusCode.NotFound);
        client.DefaultRequestHeaders.Host = null;
        using (var proxied = new HttpRequestMessage(HttpMethod.Post, TestPixApprovalUrl(chargeId)))
        {
            proxied.Headers.Add("X-Forwarded-For", "127.0.0.1");
            using var proxiedResponse = await client.SendAsync(proxied);
            proxiedResponse.StatusCode.Should().Be(HttpStatusCode.NotFound);
        }

        var approval = await client.PostAsync(TestPixApprovalUrl(chargeId), null);
        approval.StatusCode.Should().Be(HttpStatusCode.OK, await approval.Content.ReadAsStringAsync());
        var applied = await approval.Content.ReadFromJsonAsync<JsonElement>();
        applied.GetProperty("chargeId").GetGuid().Should().Be(chargeId);
        applied.GetProperty("simulated").GetBoolean().Should().BeTrue();
        applied.GetProperty("alreadyPaid").GetBoolean().Should().BeFalse();
        var paidAt = applied.GetProperty("paidAtUtc").GetDateTime();

        var replay = await client.PostAsync(TestPixApprovalUrl(chargeId), null);
        replay.StatusCode.Should().Be(HttpStatusCode.OK);
        var repeated = await replay.Content.ReadFromJsonAsync<JsonElement>();
        repeated.GetProperty("alreadyPaid").GetBoolean().Should().BeTrue();
        repeated.GetProperty("paidAtUtc").GetDateTime().Should().Be(paidAt);

        using var scope = _factory.Services.CreateScope();
        var verify = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var charge = await verify.SellerSubscriptionCharges.SingleAsync(x => x.Id == chargeId);
        charge.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        charge.GatewayPaymentId.Should().Be(payment.PaymentId);
        charge.QrCode.Should().BeNull();
        charge.QrCodeBase64.Should().BeNull();
        var subscription = await verify.SellerSubscriptions.SingleAsync(x => x.StoreId == seller.StoreId);
        subscription.Status.Should().Be(SellerSubscriptionBillingStatus.Active);
        subscription.NextBillingDateUtc.Should().Be(seller.Charge.BillingPeriodEndUtc);
        (await verify.SellerSubscriptionCharges.CountAsync(x => x.SubscriptionId == subscription.Id && x.Id != chargeId)).Should().Be(1);
        (await verify.SellerSubscriptionChargeHistories.CountAsync(x => x.GatewayChargeId == payment.PaymentId)).Should().Be(1);
        var simulatedAudit = await verify.AuditLogs.SingleAsync(x =>
            x.EntityId == chargeId && x.Event == "SubscriptionPixApprovalSimulated");
        var adminId = await verify.Users.Where(x => x.Email == "admin@urbeat.local").Select(x => x.Id).SingleAsync();
        simulatedAudit.UserId.Should().Be(adminId);
        (await verify.SubscriptionWebhookEvents.CountAsync(x => x.EventKey == $"mp-sub:{payment.PaymentId}:approved:accredited"))
            .Should().Be(1);
        var finalStore = await verify.Stores.SingleAsync(x => x.Id == seller.StoreId);
        finalStore.IsSubscriptionBlocked.Should().BeFalse();
        finalStore.IsOpen.Should().BeTrue(
            "o pagamento libera o bloqueio e a loja volta a operar sem o lojista precisar reabrir");
    }

    [Theory]
    [InlineData("ORD123456789", "pix", "bank_transfer", false, SellerSubscriptionChargeStatus.Pending, 30)]
    [InlineData("123456789", "pix", "bank_transfer", false, SellerSubscriptionChargeStatus.Paid, 30)]
    [InlineData("ORDSIM202612021112131234", "pix", "bank_transfer", true, SellerSubscriptionChargeStatus.Pending, 30)]
    [InlineData("ORDSIMBAD", "pix", "bank_transfer", false, SellerSubscriptionChargeStatus.Pending, 30)]
    [InlineData("ORDSIM202612021112131234", "visa", "bank_transfer", false, SellerSubscriptionChargeStatus.Pending, 30)]
    [InlineData("ORDSIM202612021112131234", "pix", "bank_transfer", false, SellerSubscriptionChargeStatus.Cancelled, 30)]
    [InlineData("ORDSIM202612021112131234", "pix", "bank_transfer", false, SellerSubscriptionChargeStatus.Pending, -1)]
    [InlineData("ORDSIM202612021112131234", "pix", "bank_transfer", false, SellerSubscriptionChargeStatus.Pending, null)]
    public async Task TestPixApproval_RejectsIneligiblePaymentsWithoutChangingState(
        string paymentId, string method, string type, bool sandbox, SellerSubscriptionChargeStatus status, int? expiresInMinutes)
    {
        var seller = await CreateSellerWithPayableChargeAsync();
        var chargeId = seller.Charge.ChargeId;
        using (var setup = _factory.Services.CreateScope())
        {
            var db = setup.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var charge = await db.SellerSubscriptionCharges.SingleAsync(x => x.Id == chargeId);
            charge.Gateway = "MercadoPago";
            charge.GatewayPaymentId = paymentId;
            charge.GatewayPaymentMethodId = method;
            charge.GatewayPaymentTypeId = type;
            charge.IsSandbox = sandbox;
            charge.Status = status;
            charge.PaymentExpiresAtUtc = expiresInMinutes is int minutes ? DateTime.UtcNow.AddMinutes(minutes) : null;
            await db.SaveChangesAsync();
        }

        using var host = CreatePixApprovalHost("Development", true, seller.StoreId);
        using var client = host.CreateClient(new() { AllowAutoRedirect = false });
        await AuthenticateTestAdminAsync(client);
        var result = await client.PostAsync(TestPixApprovalUrl(chargeId), null);
        result.StatusCode.Should().Be(HttpStatusCode.Conflict);

        using var scope = _factory.Services.CreateScope();
        var verify = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var persisted = await verify.SellerSubscriptionCharges.SingleAsync(x => x.Id == chargeId);
        persisted.Status.Should().Be(status);
        persisted.GatewayPaymentId.Should().Be(paymentId);
        persisted.PaidAtUtc.Should().BeNull();
        (await verify.AuditLogs.AnyAsync(x => x.EntityId == chargeId && x.Event == "SubscriptionPixApprovalSimulated")).Should().BeFalse();
        (await verify.SubscriptionWebhookEvents.AnyAsync(x => x.ExternalReference == chargeId.ToString())).Should().BeFalse();
    }

    private static string TestPixApprovalUrl(Guid chargeId) => $"/api/test/webhooks/subscriptions/pix/{chargeId}/approve";

    private Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> CreatePixApprovalHost(
        string environment, bool enabled, Guid? storeId, IPAddress? remoteIp = null)
        => _factory.WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment(environment);
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Testing:SubscriptionPixApproval:Enabled"] = enabled.ToString(),
                ["Testing:SubscriptionPixApproval:StoreId"] = storeId?.ToString()
            }));
            builder.ConfigureServices(services =>
            {
                services.AddHangfire(config => config.UseInMemoryStorage());
                services.AddSingleton<IStartupFilter>(new TestRemoteIpFilter(remoteIp ?? IPAddress.Loopback));
            });
        });

    private static async Task AuthenticateTestAdminAsync(HttpClient client)
    {
        client.DefaultRequestHeaders.Authorization = null;
        var login = await client.PostAsJsonAsync("/api/auth/login/admin", new LoginRequestDto
        {
            Email = "admin@urbeat.local",
            Password = "Admin12345"
        });
        login.EnsureSuccessStatusCode();
        var token = (await login.Content.ReadFromJsonAsync<AuthTokenResponseDto>())!;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token.AccessToken);
    }

    private sealed class TestRemoteIpFilter(IPAddress ipAddress) : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (context, nextMiddleware) =>
            {
                context.Connection.RemoteIpAddress = ipAddress;
                await nextMiddleware(context);
            });
            next(app);
        };
    }

    [Fact]
    public async Task PixPayment_ShouldWaitForWebhookThenMarkPaidAndOpenNextCycle()
    {
        var seller = await CreateSellerWithPayableChargeAsync();

        var brickResponse = await seller.Client.GetAsync(
            $"/api/subscriptions/payment-brick?chargeId={seller.Charge.ChargeId}");
        brickResponse.StatusCode.Should().Be(HttpStatusCode.OK, await brickResponse.Content.ReadAsStringAsync());
        var brick = await brickResponse.Content.ReadFromJsonAsync<SubscriptionPaymentBrickConfigurationDto>();
        brick.Should().NotBeNull();
        brick!.ChargeId.Should().Be(seller.Charge.ChargeId);
        brick.Amount.Should().Be(seller.Charge.Amount);
        brick.AmountInCents.Should().Be((long)Math.Round(seller.Charge.Amount * 100m, MidpointRounding.AwayFromZero));
        brick.PayerEmail.Should().Be(seller.Email);
        brick.MaxInstallments.Should().BeGreaterThan(0);

        var createResponse = await seller.Client.PostAsJsonAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/payments",
            new CreateSubscriptionChargePaymentRequestDto
            {
                PaymentMethod = SubscriptionPaymentMethod.Pix,
                PayerCpf = "12345678909"
            });
        createResponse.StatusCode.Should().Be(HttpStatusCode.OK, await createResponse.Content.ReadAsStringAsync());
        var created = await createResponse.Content.ReadFromJsonAsync<CreateSubscriptionChargePaymentResponseDto>();
        created.Should().NotBeNull();
        created!.PaymentId.Should().NotBeNullOrWhiteSpace();
        created.Status.Should().Be("pending");
        created.IsSimulated.Should().BeTrue();
        created.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        created.Charge.QrCode.Should().NotBeNullOrWhiteSpace();
        created.Charge.QrCodeBase64.Should().NotBeNullOrWhiteSpace();
        created.Charge.IsPayable.Should().BeFalse("um PIX já criado espera o pagamento, não um novo QR");

        var polling = await seller.Client.GetFromJsonAsync<CurrentSubscriptionChargeDto>(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}");
        polling.Should().NotBeNull();
        polling!.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        polling.GatewayPaymentId.Should().Be(created.PaymentId);

        var webhookClient = _factory.CreateClient(new() { AllowAutoRedirect = false });
        var webhookPayload = $"{{\"type\":\"payment\",\"data\":{{\"id\":\"{created.PaymentId}\"}}}}";

        var webhook = await webhookClient.PostAsync(
            "/api/webhooks/mercadopago",
            new StringContent(webhookPayload, Encoding.UTF8, "application/json"));
        webhook.StatusCode.Should().Be(HttpStatusCode.OK);

        // Reentrega do mesmo evento: aceita, mas não repete transições nem cria outro ciclo.
        var replay = await webhookClient.PostAsync(
            "/api/webhooks/mercadopago",
            new StringContent(webhookPayload, Encoding.UTF8, "application/json"));
        replay.StatusCode.Should().Be(HttpStatusCode.OK);

        var paid = await seller.Client.GetFromJsonAsync<CurrentSubscriptionChargeDto>(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}");
        paid.Should().NotBeNull();
        paid!.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        paid.IsPayable.Should().BeFalse();
        paid.PaidAtUtc.Should().NotBeNull();
        paid.GatewayPaymentId.Should().Be(created.PaymentId);
        paid.GatewayPaymentMethodId.Should().Be("pix");
        paid.QrCode.Should().BeNull("o PIX já não precisa ser exibido depois do pagamento");

        var anew = await seller.Client.GetFromJsonAsync<SellerSubscriptionMyResponseDto>("/api/subscriptions/my");
        anew.Should().NotBeNull();
        anew!.StoreBlocked.Should().BeFalse();
        anew.CurrentCharge.Should().NotBeNull();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();

            var subscription = await db.SellerSubscriptions
                .SingleAsync(x => x.StoreId == seller.StoreId);
            subscription.NextBillingDateUtc.Should().Be(seller.Charge.BillingPeriodEndUtc);
            subscription.Status.Should().Be(SellerSubscriptionBillingStatus.Active);

            var status = await db.SellerSubscriptionStatuses
                .SingleAsync(x => x.SellerUserId == subscription.SellerUserId);
            status.NextDueDateUtc.Should().Be(seller.Charge.BillingPeriodEndUtc);
            status.BillingStatus.Should().Be(SellerSubscriptionBillingStatus.Active);

            var charges = await db.SellerSubscriptionCharges
                .Where(x => x.StoreId == seller.StoreId)
                .OrderBy(x => x.DueDateUtc)
                .ToListAsync();

            charges.Should().HaveCount(2, "o pagamento abre exatamente um ciclo futuro");
            charges[0].Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
            charges[1].Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
            charges[1].DueDateUtc.Should().Be(seller.Charge.BillingPeriodEndUtc);
            charges[1].IdempotencyKey.Should().Be(
                $"subscription:{subscription.Id}:cycle:{SaoPauloCalendar.GetLocalDate(seller.Charge.BillingPeriodEndUtc):yyyy-MM-dd}");

            // Uma transição por estado distinto: pending na resposta síncrona e approved no webhook.
            // A reentrega do webhook reencontra o EventKey e não grava nada.
            var eventKeys = await db.SubscriptionWebhookEvents
                .Where(x => x.SellerUserId == subscription.SellerUserId)
                .Select(x => x.EventKey)
                .ToListAsync();
            eventKeys.Should().HaveCount(2, "o replay do mesmo evento não grava outro registro");
            eventKeys.Should().Contain($"mp-sub:{created.PaymentId}:pending:pending_waiting_transfer");
            eventKeys.Should().Contain(
                key => key.StartsWith($"mp-sub:{created.PaymentId}:approved:", StringComparison.Ordinal));

            var history = await db.SellerSubscriptionChargeHistories
                .SingleAsync(x => x.GatewayChargeId == created.PaymentId);
            history.BillingStatus.Should().Be(SellerSubscriptionBillingStatus.Active);
        }

        // Cobrança paga não aceita um segundo pagamento.
        var secondAttempt = await seller.Client.PostAsJsonAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/payments",
            new CreateSubscriptionChargePaymentRequestDto
            {
                PaymentMethod = SubscriptionPaymentMethod.Pix,
                PayerCpf = "12345678909"
            });
        secondAttempt.StatusCode.Should().Be(HttpStatusCode.Conflict);
    }

    /// <summary>
    /// Cartão aprovado na simulação (sem token de plataforma) segue o mesmo caminho da Orders API:
    /// a criação já traz <c>approved</c>, o reconciler aplica o pagamento de forma síncrona e o
    /// ciclo seguinte é aberto sem depender de webhook.
    /// </summary>
    [Fact]
    public async Task SimulatedApprovedCard_ShouldMarkPaidImmediatelyAndOpenTheNextCycle()
    {
        var seller = await CreateSellerWithPayableChargeAsync();

        var createResponse = await seller.Client.PostAsJsonAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/payments",
            new CreateSubscriptionChargePaymentRequestDto
            {
                PaymentMethod = SubscriptionPaymentMethod.CreditCard,
                CardToken = "brick-simulated-card-token",
                PaymentMethodId = "visa",
                PaymentTypeId = "credit_card",
                Installments = 1
            });
        createResponse.StatusCode.Should().Be(HttpStatusCode.OK, await createResponse.Content.ReadAsStringAsync());
        var created = await createResponse.Content.ReadFromJsonAsync<CreateSubscriptionChargePaymentResponseDto>();
        created.Should().NotBeNull();
        created!.PaymentId.Should().NotBeNullOrWhiteSpace("o id da order do Mercado Pago é o id do pagamento");
        created.Status.Should().Be("approved");
        created.StatusDetail.Should().Be("accredited");
        created.IsSimulated.Should().BeTrue();
        created.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        created.Charge.IsPayable.Should().BeFalse();
        created.Charge.QrCode.Should().BeNull("cartão não produz QR Code de PIX");

        var paid = await seller.Client.GetFromJsonAsync<CurrentSubscriptionChargeDto>(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}");
        paid.Should().NotBeNull();
        paid!.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        paid.PaidAtUtc.Should().NotBeNull();
        paid.GatewayPaymentId.Should().Be(created.PaymentId);
        paid.GatewayPaymentMethodId.Should().Be("visa");
        paid.GatewayPaymentTypeId.Should().Be("credit_card");

        var anew = await seller.Client.GetFromJsonAsync<SellerSubscriptionMyResponseDto>("/api/subscriptions/my");
        anew.Should().NotBeNull();
        anew!.StoreBlocked.Should().BeFalse();
        anew.CurrentCharge.Should().NotBeNull("o próximo ciclo já fica disponível para pagamento");

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var charges = await db.SellerSubscriptionCharges
            .Where(x => x.StoreId == seller.StoreId)
            .OrderBy(x => x.DueDateUtc)
            .ToListAsync();

        charges.Should().HaveCount(2, "o pagamento abre exatamente um ciclo futuro");
        charges[0].Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        charges[1].Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
        charges[1].DueDateUtc.Should().Be(seller.Charge.BillingPeriodEndUtc);
    }

    [Fact]
    public async Task PaymentBrickAndPayment_ShouldHideChargeOfAnotherSeller()
    {
        var owner = await CreateSellerWithPayableChargeAsync();
        var intruder = await CreateSellerWithPayableChargeAsync();

        var brick = await intruder.Client.GetAsync(
            $"/api/subscriptions/payment-brick?chargeId={owner.Charge.ChargeId}");
        brick.StatusCode.Should().Be(HttpStatusCode.NotFound);

        var payment = await intruder.Client.PostAsJsonAsync(
            $"/api/subscriptions/charges/{owner.Charge.ChargeId}/payments",
            new CreateSubscriptionChargePaymentRequestDto
            {
                PaymentMethod = SubscriptionPaymentMethod.Pix,
                PayerCpf = "12345678909"
            });
        payment.StatusCode.Should().Be(HttpStatusCode.NotFound);

        var polling = await intruder.Client.GetAsync($"/api/subscriptions/charges/{owner.Charge.ChargeId}");
        polling.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Webhook_ShouldRejectMissingOrInvalidSignature_AndAcceptSignedDelivery()
    {
        var seller = await CreateSellerWithPayableChargeAsync();

        var createResponse = await seller.Client.PostAsJsonAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/payments",
            new CreateSubscriptionChargePaymentRequestDto
            {
                PaymentMethod = SubscriptionPaymentMethod.Pix,
                PayerCpf = "12345678909"
            });
        createResponse.StatusCode.Should().Be(HttpStatusCode.OK, await createResponse.Content.ReadAsStringAsync());
        var created = await createResponse.Content.ReadFromJsonAsync<CreateSubscriptionChargePaymentResponseDto>();

        // Host próprio, com o segredo dedicado configurado: o restante da suíte continua no
        // modo de compatibilidade (sem segredo) usado pelos testes de webhook de pedido.
        using var securedFactory = _factory.WithWebHostBuilder(builder =>
            builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["MercadoPago:WebhooksSecret"] = WebhookSecret
                })));

        var webhookClient = securedFactory.CreateClient(new() { AllowAutoRedirect = false });
        var payload = $"{{\"type\":\"payment\",\"data\":{{\"id\":\"{created!.PaymentId}\"}}}}";
        var requestId = $"req-{Guid.NewGuid():N}";
        var query = $"?data.id={created.PaymentId}";

        var missingSignature = await webhookClient.PostAsync(
            $"/api/webhooks/mercadopago{query}",
            new StringContent(payload, Encoding.UTF8, "application/json"));
        missingSignature.StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        var invalidRequest = new HttpRequestMessage(HttpMethod.Post, $"/api/webhooks/mercadopago{query}")
        {
            Content = new StringContent(payload, Encoding.UTF8, "application/json")
        };
        invalidRequest.Headers.TryAddWithoutValidation(
            "x-signature",
            $"ts={DateTimeOffset.UtcNow.ToUnixTimeSeconds()},v1={new string('a', 64)}");
        invalidRequest.Headers.TryAddWithoutValidation("x-request-id", requestId);
        (await webhookClient.SendAsync(invalidRequest)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
        var manifest = MercadoPagoWebhookSignature.BuildManifest(created.PaymentId, requestId, ts);
        var signature = Convert.ToHexString(
            HMACSHA256.HashData(Encoding.UTF8.GetBytes(WebhookSecret), Encoding.UTF8.GetBytes(manifest))).ToLowerInvariant();

        var signedRequest = new HttpRequestMessage(HttpMethod.Post, $"/api/webhooks/mercadopago{query}")
        {
            Content = new StringContent(payload, Encoding.UTF8, "application/json")
        };
        signedRequest.Headers.TryAddWithoutValidation("x-signature", $"ts={ts},v1={signature}");
        signedRequest.Headers.TryAddWithoutValidation("x-request-id", requestId);

        var signed = await webhookClient.SendAsync(signedRequest);
        signed.StatusCode.Should().Be(HttpStatusCode.OK);

        var paid = await seller.Client.GetFromJsonAsync<CurrentSubscriptionChargeDto>(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}");
        paid!.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
    }

    /// <summary>
    /// O ambiente de teste do Mercado Pago assina as entregas com o próprio segredo de webhook, que
    /// pode ser diferente do de produção. Os dois são aceitos: recusar o de teste faria o pago em
    /// sandbox nunca chegar.
    /// </summary>
    [Fact]
    public async Task Webhook_ShouldAcceptTheSandboxSecret_WhenBothSecretsAreConfigured()
    {
        var seller = await CreateSellerWithPayableChargeAsync();

        var createResponse = await seller.Client.PostAsJsonAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/payments",
            new CreateSubscriptionChargePaymentRequestDto
            {
                PaymentMethod = SubscriptionPaymentMethod.Pix,
                PayerCpf = "12345678909"
            });
        createResponse.StatusCode.Should().Be(HttpStatusCode.OK, await createResponse.Content.ReadAsStringAsync());
        var created = await createResponse.Content.ReadFromJsonAsync<CreateSubscriptionChargePaymentResponseDto>();

        const string sandboxSecret = "test-mercadopago-sandbox-webhook-secret";
        using var securedFactory = _factory.WithWebHostBuilder(builder =>
            builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["MercadoPago:WebhooksSecret"] = WebhookSecret,
                    ["MercadoPago:SandboxWebhooksSecret"] = sandboxSecret
                })));

        var webhookClient = securedFactory.CreateClient(new() { AllowAutoRedirect = false });
        var payload = $"{{\"type\":\"payment\",\"data\":{{\"id\":\"{created!.PaymentId}\"}}}}";
        var requestId = $"req-{Guid.NewGuid():N}";
        var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
        var manifest = MercadoPagoWebhookSignature.BuildManifest(created.PaymentId, requestId, ts);

        var sandboxSignature = Convert.ToHexString(
            HMACSHA256.HashData(Encoding.UTF8.GetBytes(sandboxSecret), Encoding.UTF8.GetBytes(manifest))).ToLowerInvariant();

        var signedRequest = new HttpRequestMessage(
            HttpMethod.Post,
            $"/api/webhooks/mercadopago?data.id={created.PaymentId}")
        {
            Content = new StringContent(payload, Encoding.UTF8, "application/json")
        };
        signedRequest.Headers.TryAddWithoutValidation("x-signature", $"ts={ts},v1={sandboxSignature}");
        signedRequest.Headers.TryAddWithoutValidation("x-request-id", requestId);

        var signed = await webhookClient.SendAsync(signedRequest);
        signed.StatusCode.Should().Be(HttpStatusCode.OK, await signed.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task ChargeWithPaymentUnderReview_ShouldNotOfferAnotherAttempt()
    {
        var seller = await CreateSellerWithPayableChargeAsync();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var charge = await db.SellerSubscriptionCharges.SingleAsync(x => x.Id == seller.Charge.ChargeId);

            // Cartão em análise: pendente, sem expiração de PIX. O gateway ainda pode aprovar
            // esse pagamento, então um segundo POST duplicaria a cobrança do mesmo ciclo.
            charge.Status = SellerSubscriptionChargeStatus.Pending;
            charge.PaymentExpiresAtUtc = null;
            charge.GatewayPaymentId = $"mp-review-{Guid.NewGuid():N}";
            charge.GatewayPaymentMethodId = "visa";
            charge.GatewayPaymentTypeId = "credit_card";
            charge.MarkAsUpdated();
            await db.SaveChangesAsync();
        }

        var my = await seller.Client.GetFromJsonAsync<SellerSubscriptionMyResponseDto>("/api/subscriptions/my");
        my.Should().NotBeNull();
        my!.CurrentCharge.Should().NotBeNull();
        my.CurrentCharge!.IsPayable.Should().BeFalse();
        my.CurrentCharge.StatusLabel.Should().Be("Pagamento em análise");

        var brick = await seller.Client.GetAsync(
            $"/api/subscriptions/payment-brick?chargeId={seller.Charge.ChargeId}");
        brick.StatusCode.Should().Be(HttpStatusCode.NotFound);

        var payment = await seller.Client.PostAsJsonAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/payments",
            new CreateSubscriptionChargePaymentRequestDto
            {
                PaymentMethod = SubscriptionPaymentMethod.Pix,
                PayerCpf = "12345678909"
            });
        payment.StatusCode.Should().Be(HttpStatusCode.Conflict);
    }

    /// <summary>
    /// "Cancelar PIX e pagar com cartão": o lojista não precisa esperar a expiração do PIX para
    /// trocar de forma de pagamento. O cancelamento devolve a cobrança a <c>AwaitingGateway</c>
    /// (pagável) e o cartão seguinte paga o mesmo ciclo.
    /// </summary>
    [Fact]
    public async Task CancelPix_ShouldReleaseTheCharge_AndLetTheCardPayTheSameCycle()
    {
        var seller = await CreateSellerWithPayableChargeAsync();

        var pixResponse = await seller.Client.PostAsJsonAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/payments",
            new CreateSubscriptionChargePaymentRequestDto
            {
                PaymentMethod = SubscriptionPaymentMethod.Pix,
                PayerCpf = "12345678909"
            });
        pixResponse.StatusCode.Should().Be(HttpStatusCode.OK, await pixResponse.Content.ReadAsStringAsync());
        var pix = await pixResponse.Content.ReadFromJsonAsync<CreateSubscriptionChargePaymentResponseDto>();
        pix!.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        pix.Charge.IsPayable.Should().BeFalse("com PIX em aberto não se cria outro pagamento");

        var cancelResponse = await seller.Client.PostAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/pix/cancel",
            content: null);
        cancelResponse.StatusCode.Should().Be(HttpStatusCode.OK, await cancelResponse.Content.ReadAsStringAsync());
        var cancelled = await cancelResponse.Content.ReadFromJsonAsync<CancelSubscriptionChargePixResponseDto>();

        cancelled.Should().NotBeNull();
        cancelled!.GatewayChecked.Should().BeTrue();
        cancelled.Cancelled.Should().BeTrue();
        cancelled.PaymentConfirmed.Should().BeFalse();
        cancelled.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
        cancelled.Charge.IsPayable.Should().BeTrue("o objetivo é liberar o cartão na hora");
        cancelled.Charge.GatewayPaymentId.Should().BeNull("o PIX cancelado não está mais em aberto");
        cancelled.Charge.QrCode.Should().BeNull();
        cancelled.Charge.QrCodeBase64.Should().BeNull();
        cancelled.Charge.PaymentExpiresAtUtc.Should().BeNull();
        cancelled.Notice.Should().NotBeNullOrWhiteSpace();

        var polling = await seller.Client.GetFromJsonAsync<CurrentSubscriptionChargeDto>(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}");
        polling!.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
        polling.IsPayable.Should().BeTrue();

        var cardResponse = await seller.Client.PostAsJsonAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/payments",
            new CreateSubscriptionChargePaymentRequestDto
            {
                PaymentMethod = SubscriptionPaymentMethod.CreditCard,
                CardToken = "brick-simulated-card-token",
                PaymentMethodId = "visa",
                PaymentTypeId = "credit_card",
                Installments = 1
            });
        cardResponse.StatusCode.Should().Be(HttpStatusCode.OK, await cardResponse.Content.ReadAsStringAsync());
        var card = await cardResponse.Content.ReadFromJsonAsync<CreateSubscriptionChargePaymentResponseDto>();
        card!.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        card.PaymentId.Should().NotBe(pix.PaymentId, "o cartão cria um pagamento novo, não reaproveita o PIX");
    }

    [Fact]
    public async Task CancelPix_ShouldBeIdempotent_WhenThereIsNoPixInFlight()
    {
        var seller = await CreateSellerWithPayableChargeAsync();

        foreach (var attempt in new[] { 1, 2 })
        {
            var response = await seller.Client.PostAsync(
                $"/api/subscriptions/charges/{seller.Charge.ChargeId}/pix/cancel",
                content: null);
            response.StatusCode.Should().Be(
                HttpStatusCode.OK,
                "repetir o cancelamento é seguro e não pode virar erro na tela (tentativa {0})",
                attempt);

            var result = await response.Content.ReadFromJsonAsync<CancelSubscriptionChargePixResponseDto>();
            result!.GatewayChecked.Should().BeFalse("sem PIX em aberto o gateway nem é consultado");
            result.Cancelled.Should().BeFalse();
            result.PaymentConfirmed.Should().BeFalse();
            result.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
            result.Charge.IsPayable.Should().BeTrue();
        }
    }

    [Fact]
    public async Task CancelPix_ShouldKeepThePayment_WhenTheChargeIsAlreadyPaid()
    {
        var seller = await CreateSellerWithPayableChargeAsync();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var charge = await db.SellerSubscriptionCharges.SingleAsync(x => x.Id == seller.Charge.ChargeId);
            charge.Status = SellerSubscriptionChargeStatus.Paid;
            charge.PaidAtUtc = DateTime.UtcNow;
            charge.MarkAsUpdated();
            await db.SaveChangesAsync();
        }

        var response = await seller.Client.PostAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/pix/cancel",
            content: null);
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        var result = await response.Content.ReadFromJsonAsync<CancelSubscriptionChargePixResponseDto>();

        result!.PaymentConfirmed.Should().BeTrue("pagamento confirmado nunca é desfeito");
        result.Cancelled.Should().BeFalse();
        result.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
    }

    [Fact]
    public async Task CancelPix_ShouldConflict_ForACardPaymentUnderReview()
    {
        var seller = await CreateSellerWithPayableChargeAsync();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var charge = await db.SellerSubscriptionCharges.SingleAsync(x => x.Id == seller.Charge.ChargeId);
            charge.Status = SellerSubscriptionChargeStatus.Pending;
            charge.PaymentExpiresAtUtc = null;
            charge.GatewayPaymentId = $"mp-review-{Guid.NewGuid():N}";
            charge.GatewayPaymentMethodId = "visa";
            charge.GatewayPaymentTypeId = "credit_card";
            charge.MarkAsUpdated();
            await db.SaveChangesAsync();
        }

        var response = await seller.Client.PostAsync(
            $"/api/subscriptions/charges/{seller.Charge.ChargeId}/pix/cancel",
            content: null);

        response.StatusCode.Should().Be(
            HttpStatusCode.Conflict,
            "cancelar um cartão em análise esconderia um pagamento que ainda pode ser aprovado");
        response.Content.Headers.ContentType?.MediaType.Should().Be(
            "application/problem+json",
            "o frontend precisa ler a mensagem do servidor em `detail`");
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        body.RootElement.GetProperty("detail").GetString().Should().Be(
            "Este pagamento está em análise e não pode ser cancelado; aguarde a confirmação do Mercado Pago.");
    }

    [Fact]
    public async Task CancelPix_ShouldHideChargeOfAnotherSeller()
    {
        var owner = await CreateSellerWithPayableChargeAsync();
        var intruder = await CreateSellerWithPayableChargeAsync();

        var response = await intruder.Client.PostAsync(
            $"/api/subscriptions/charges/{owner.Charge.ChargeId}/pix/cancel",
            content: null);

        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    private sealed record SellerFixture(
        HttpClient Client,
        string Email,
        Guid StoreId,
        CurrentSubscriptionChargeDto Charge);

    private async Task<SellerFixture> CreateSellerWithPayableChargeAsync()
    {
        var client = _factory.CreateClient(new() { AllowAutoRedirect = false });
        var email = $"plan.payment.{Guid.NewGuid():N}@urbeat.local";

        await _factory.RegisterSellerAsync(client, email, SellerPassword, "Seller Pagamento");

        var login = await client.PostAsJsonAsync("/api/auth/login/seller", new LoginRequestDto
        {
            Email = email,
            Password = SellerPassword
        });
        login.StatusCode.Should().Be(HttpStatusCode.OK, await login.Content.ReadAsStringAsync());
        var token = await login.Content.ReadFromJsonAsync<AuthTokenResponseDto>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token!.AccessToken);

        var storeResponse = await client.PostAsJsonAsync("/api/stores", new CreateStoreRequestDto
        {
            Name = "Loja Pagamento",
            Slug = $"loja-pagamento-{Guid.NewGuid():N}",
            PhoneNumber = "11987770000",
            CuisineType = "Pizza",
            MaxDeliveryRadiusKm = 5
        });
        storeResponse.StatusCode.Should().Be(
            HttpStatusCode.Created,
            await storeResponse.Content.ReadAsStringAsync());
        var store = await storeResponse.Content.ReadFromJsonAsync<StoreResponseDto>();

        var my = await client.GetFromJsonAsync<SellerSubscriptionMyResponseDto>("/api/subscriptions/my");
        my.Should().NotBeNull();
        my!.StoreId.Should().Be(store!.Id);
        my.CurrentCharge.Should().NotBeNull("a contratação abre a primeira cobrança");
        my.CurrentCharge!.IsPayable.Should().BeTrue();

        return new SellerFixture(client, email, store.Id, my.CurrentCharge);
    }
}
