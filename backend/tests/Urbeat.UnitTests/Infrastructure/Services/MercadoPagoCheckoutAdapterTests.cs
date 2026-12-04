using System.Text.Json;
using FluentAssertions;
using Urbeat.Application.Interfaces;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Payments;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// Contrato do adapter com a Orders API do Mercado Pago (<c>POST /v1/orders</c> e
/// <c>GET /v1/orders/{id}</c>). A API legada de payments devolve 401 para credenciais de
/// aplicação registrada como "orders", então o formato do payload e a normalização do status
/// da order são o que mantém o pagamento da assinatura funcionando.
/// </summary>
public sealed class MercadoPagoCheckoutAdapterTests : IDisposable
{
    private readonly ApplicationDbContext _db;

    public MercadoPagoCheckoutAdapterTests()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-mp-adapter-{Guid.NewGuid():N}")
            .Options;
        _db = new ApplicationDbContext(options);
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public void MercadoPagoOptions_ShouldDefaultAllowSimulationToFalse()
    {
        new MercadoPagoOptions().AllowSimulation.Should().BeFalse();
    }

    [Fact]
    public async Task GetPaymentDetailsAsync_ShouldThrow_WhenAccessTokenMissingAndSimulationDisabled()
    {
        var sut = CreateAdapter(allowSimulation: false);

        var act = () => sut.GetPaymentDetailsAsync("txn-real", null);

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    [Fact]
    public async Task GetPaymentDetailsAsync_ShouldReturnSimulatedApproved_WhenAccessTokenMissingAndSimulationEnabled()
    {
        var sut = CreateAdapter(allowSimulation: true);

        var details = await sut.GetPaymentDetailsAsync("txn-simulated", null);

        details.TransactionId.Should().Be("txn-simulated");
        details.Status.Should().Be("approved");
        details.IsSimulated.Should().BeTrue();
    }

    [Fact]
    public async Task CreateCheckoutAsync_ShouldThrow_WhenAccessTokenMissingAndSimulationDisabled()
    {
        var sut = CreateAdapter(allowSimulation: false);

        var act = () => sut.CreateCheckoutAsync(CreateCheckoutRequest(), null);

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    [Fact]
    public async Task CreateCheckoutAsync_ShouldReturnFakeCheckout_WhenAccessTokenMissingAndSimulationEnabled()
    {
        var sut = CreateAdapter(allowSimulation: true);

        var result = await sut.CreateCheckoutAsync(CreateCheckoutRequest(), null);

        result.TransactionId.Should().StartWith("pref_");
        result.CheckoutUrl.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldThrow_WhenAccessTokenMissingAndSimulationDisabled()
    {
        var sut = CreateAdapter(allowSimulation: false);

        var act = () => sut.CreateOrderPaymentAsync(CreatePixRequest());

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldReturnSimulatedPendingPix_WhenAccessTokenMissingAndSimulationEnabled()
    {
        var sut = CreateAdapter(allowSimulation: true);

        var result = await sut.CreateOrderPaymentAsync(CreatePixRequest());

        result.OrderId.Should().StartWith("ORD");
        result.Status.Should().Be("pending");
        result.StatusDetail.Should().Be("pending_waiting_transfer");
        result.QrCode.Should().NotBeNullOrWhiteSpace();
        result.QrCodeBase64.Should().NotBeNullOrWhiteSpace();
        result.Amount.Should().Be(99.90m);
        result.ExpiresAtUtc.Should().NotBeNull("o PIX simulado precisa vencer para liberar nova tentativa");
        result.IsSimulated.Should().BeTrue();
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldPostPixOrderPayload_WithCpfOnTheOrderPayerAndIdempotencyHeader()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler);

        var result = await sut.CreateOrderPaymentAsync(CreatePixRequest());

        handler.RequestMethod.Should().Be(HttpMethod.Post);
        handler.RequestPath.Should().Be("/v1/orders");
        handler.AuthorizationScheme.Should().Be("Bearer");
        handler.AuthorizationParameter.Should().Be("TEST-ACCESS-TOKEN");
        handler.IdempotencyKey.Should().Be("sub-charge:pix-1");

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var root = body.RootElement;
        root.GetProperty("type").GetString().Should().Be("online");
        root.GetProperty("processing_mode").GetString().Should().Be("automatic");
        root.GetProperty("total_amount").GetString().Should().Be("99.90", "a Orders API recebe o valor como string");
        root.GetProperty("external_reference").GetString().Should().Be("charge-1");
        root.GetProperty("description").GetString().Should().Be("Assinatura mensal - Plano Pro",
            "a descrição é campo da order, não do item de pagamento");

        var payer = root.GetProperty("payer");
        payer.GetProperty("email").GetString().Should().Be("lojista@teste.com");
        payer.GetProperty("identification").GetProperty("type").GetString().Should().Be("CPF");
        payer.GetProperty("identification").GetProperty("number").GetString().Should().Be("12345678909",
            "o CPF exigido pelo PIX vive no payer da order");

        root.TryGetProperty("notification_url", out _).Should().BeFalse(
            "na Orders API a notificação é configurada no painel do Mercado Pago");

        var transaction = root.GetProperty("transactions").GetProperty("payments")[0];
        transaction.GetProperty("amount").GetString().Should().Be("99.90");
        transaction.TryGetProperty("payer", out _).Should().BeFalse(
            "o item de pagamento não aceita payer");
        transaction.TryGetProperty("description", out _).Should().BeFalse(
            "o item de pagamento não aceita description");
        transaction.TryGetProperty("currency_id", out _).Should().BeFalse(
            "o item de pagamento não aceita currency_id");

        var paymentMethod = transaction.GetProperty("payment_method");
        paymentMethod.GetProperty("id").GetString().Should().Be("pix");
        paymentMethod.GetProperty("type").GetString().Should().Be("bank_transfer");
        paymentMethod.TryGetProperty("token", out _).Should().BeFalse("PIX não leva token de cartão");
        paymentMethod.TryGetProperty("issuer_id", out _).Should().BeFalse("a Orders API não aceita issuer_id");
        transaction.TryGetProperty("expiration_time", out _).Should().BeFalse(
            "sem `MercadoPago:PixExpirationMinutes` configurado o gateway mantém o padrão de 24 h");
        root.TryGetProperty("date_of_expiration", out _).Should().BeFalse(
            "a Orders API não recebe a expiração do PIX na criação");

        result.OrderId.Should().Be("ORDTST01ABC123");
        result.Status.Should().Be("pending");
        result.PaymentMethodId.Should().Be("pix");
        result.PaymentTypeId.Should().Be("bank_transfer");
        result.Amount.Should().Be(99.90m, "o valor chega como string e precisa virar decimal");
        result.CurrencyId.Should().Be("BRL");
        result.QrCode.Should().Be("000201-QR-CODE");
        result.QrCodeBase64.Should().Be("iVBORw0KGgo=");
        result.TicketUrl.Should().Be("https://mercadopago.test/ticket");
        result.ExpiresAtUtc.Should().Be(
            new DateTime(2026, 12, 1, 15, 0, 0, DateTimeKind.Utc),
            "a data com offset do gateway vira o instante UTC, sem depender do fuso do host");
        result.IsSimulated.Should().BeFalse();
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldPostCardTokenAndNormalizeProcessedAsApproved()
    {
        var handler = new RecordingHttpHandler(CardOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler);

        var result = await sut.CreateOrderPaymentAsync(new MercadoPagoOrderPaymentRequest
        {
            Amount = 990m,
            Description = "Assinatura anual - Plano Pro",
            ExternalReference = "charge-2",
            PayerEmail = "lojista@teste.com",
            PaymentMethodId = "visa",
            PaymentTypeId = "credit_card",
            Token = "brick-card-token",
            Installments = 3,
            IdempotencyKey = "sub-charge:card-1"
        });

        handler.IdempotencyKey.Should().Be("sub-charge:card-1");

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var root = body.RootElement;
        var paymentMethod = root.GetProperty("transactions").GetProperty("payments")[0].GetProperty("payment_method");
        paymentMethod.GetProperty("id").GetString().Should().Be("visa");
        paymentMethod.GetProperty("type").GetString().Should().Be("credit_card");
        paymentMethod.GetProperty("token").GetString().Should().Be("brick-card-token");
        paymentMethod.GetProperty("installments").GetInt32().Should().Be(3);
        paymentMethod.TryGetProperty("issuer_id", out _).Should().BeFalse("a Orders API não aceita issuer_id");
        root.TryGetProperty("notification_url", out _).Should().BeFalse();

        result.Status.Should().Be("approved", "`processed`/`accredited` é pagamento aprovado na Orders API");
        result.PaymentMethodId.Should().Be("visa");
        result.QrCode.Should().BeNull();
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldSendPixExpirationTime_WhenConfigured()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 30);

        await sut.CreateOrderPaymentAsync(CreatePixRequest());

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var root = body.RootElement;
        var transaction = root.GetProperty("transactions").GetProperty("payments")[0];

        transaction.GetProperty("expiration_time").GetString().Should().Be(
            "PT30M",
            "a validade do PIX vai no item de pagamento como duração ISO 8601");
        transaction.GetProperty("payment_method").TryGetProperty("expiration_time", out _).Should().BeFalse(
            "`expiration_time` é irmão de `payment_method`, não campo dele");
        root.TryGetProperty("expiration_time", out _).Should().BeFalse(
            "no nível da order o campo só existe em `processing_mode=manual`");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldClampAndSendTheGatewayMinimum_WhenConfiguredBelow30()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 10);

        await sut.CreateOrderPaymentAsync(CreatePixRequest());

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var transaction = body.RootElement.GetProperty("transactions").GetProperty("payments")[0];

        transaction.GetProperty("expiration_time").GetString().Should().Be(
            "PT30M",
            "o gateway recusa expiração abaixo de 30 minutos junto com a order inteira");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldPreferTheDashboardParameterOverTheEnvironmentValue()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 30, systemParameters: CreateSystemParameters("45"));

        await sut.CreateOrderPaymentAsync(CreatePixRequest());

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var transaction = body.RootElement.GetProperty("transactions").GetProperty("payments")[0];

        transaction.GetProperty("expiration_time").GetString().Should().Be(
            "PT45M",
            "o valor do dashboard é editável sem deploy e prevalece sobre a variável de ambiente");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldOmitExpirationTime_WhenTheDashboardParameterIsZero()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 30, systemParameters: CreateSystemParameters("0"));

        await sut.CreateOrderPaymentAsync(CreatePixRequest());

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var transaction = body.RootElement.GetProperty("transactions").GetProperty("payments")[0];

        transaction.TryGetProperty("expiration_time", out _).Should().BeFalse(
            "0 significa 'não enviar': o gateway mantém o padrão de 24 h");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldClampTheDashboardParameterBelow30()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 0, systemParameters: CreateSystemParameters("10"));

        await sut.CreateOrderPaymentAsync(CreatePixRequest());

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var transaction = body.RootElement.GetProperty("transactions").GetProperty("payments")[0];

        transaction.GetProperty("expiration_time").GetString().Should().Be(
            "PT30M",
            "a faixa do gateway vale também para o valor vindo do banco");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldReflectAChangedDashboardParameterOnTheNextCall()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var valueFromDashboard = "60";
        var systemParameters = new Mock<ISystemParameterService>();
        systemParameters
            .Setup(x => x.GetValueAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => valueFromDashboard);
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 0, systemParameters: systemParameters.Object);


        await sut.CreateOrderPaymentAsync(CreatePixRequest());

        using (var first = JsonDocument.Parse(handler.RequestBody!))
        {
            first.RootElement.GetProperty("transactions").GetProperty("payments")[0]
                .GetProperty("expiration_time").GetString().Should().Be("PT1H");
        }

        valueFromDashboard = "30";
        await sut.CreateOrderPaymentAsync(CreatePixRequest());

        using var second = JsonDocument.Parse(handler.RequestBody!);
        second.RootElement.GetProperty("transactions").GetProperty("payments")[0]
            .GetProperty("expiration_time").GetString().Should().Be(
            "PT30M",
            "o adapter lê o parâmetro a cada chamada; não congela o valor no construtor");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldFallBackToTheEnvironmentValue_WhenTheParameterReadFails()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var systemParameters = new Mock<ISystemParameterService>();
        systemParameters
            .Setup(x => x.GetValueAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("banco indisponível"));
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 45, systemParameters: systemParameters.Object);

        await sut.CreateOrderPaymentAsync(CreatePixRequest());

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var transaction = body.RootElement.GetProperty("transactions").GetProperty("payments")[0];

        transaction.GetProperty("expiration_time").GetString().Should().Be(
            "PT45M",
            "uma falha ao ler a configuração não pode derrubar o pagamento");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldNotSendExpirationTimeForCard()
    {
        var handler = new RecordingHttpHandler(CardOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 30);

        await sut.CreateOrderPaymentAsync(new MercadoPagoOrderPaymentRequest
        {
            Amount = 990m,
            Description = "Assinatura anual - Plano Pro",
            ExternalReference = "charge-2",
            PayerEmail = "lojista@teste.com",
            PaymentMethodId = "visa",
            PaymentTypeId = "credit_card",
            Token = "brick-card-token",
            Installments = 3,
            IdempotencyKey = "sub-charge:card-1"
        });

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var transaction = body.RootElement.GetProperty("transactions").GetProperty("payments")[0];
        transaction.TryGetProperty("expiration_time", out _).Should().BeFalse(
            "expiração é conceito de PIX; cartão aprova na hora");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldUseConfiguredExpirationInTheFallback_WhenGatewayOmitsDateOfExpiration()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseWithoutExpirationJson());
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 30);

        var before = DateTime.UtcNow.AddMinutes(30);
        var result = await sut.CreateOrderPaymentAsync(CreatePixRequest());
        var after = DateTime.UtcNow.AddMinutes(30);

        result.ExpiresAtUtc.Should().NotBeNull();
        result.ExpiresAtUtc!.Value.Should().BeOnOrAfter(before.AddMinutes(-1)).And.BeOnOrBefore(after.AddMinutes(1),
            "sem `date_of_expiration` o fallback local precisa usar a mesma duração enviada ao gateway");
    }

    [Fact]
    public async Task GetOrderDetailsAsync_ShouldUseConfiguredExpirationInTheFallback_WhenGatewayOmitsDateOfExpiration()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseWithoutExpirationJson());
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 30);

        var before = DateTime.UtcNow.AddMinutes(30);
        var details = await sut.GetOrderDetailsAsync("ORDTST01ABC123");
        var after = DateTime.UtcNow.AddMinutes(30);

        details.ExpiresAtUtc.Should().NotBeNull();
        details.ExpiresAtUtc!.Value.Should().BeOnOrAfter(before.AddMinutes(-1)).And.BeOnOrBefore(after.AddMinutes(1),
            "a releitura da order não pode liberar a cobrança antes do gateway deixar o PIX vencer");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldKeepGatewayDateOfExpirationOverTheConfiguredFallback()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler, pixExpirationMinutes: 30);

        var result = await sut.CreateOrderPaymentAsync(CreatePixRequest());

        result.ExpiresAtUtc.Should().Be(
            new DateTime(2026, 12, 1, 15, 0, 0, DateTimeKind.Utc),
            "quando o gateway devolve `date_of_expiration`, ele prevalece sobre o fallback configurado");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldUseConfiguredExpirationInSimulatedPix()
    {
        var sut = CreateAdapter(allowSimulation: true, pixExpirationMinutes: 30);

        var before = DateTime.UtcNow.AddMinutes(30);
        var result = await sut.CreateOrderPaymentAsync(CreatePixRequest());
        var after = DateTime.UtcNow.AddMinutes(30);

        result.ExpiresAtUtc.Should().NotBeNull();
        result.ExpiresAtUtc!.Value.Should().BeOnOrAfter(before.AddMinutes(-1)).And.BeOnOrBefore(after.AddMinutes(1),
            "o PIX simulado também precisa vencer no prazo configurado para liberar o teste do cartão");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldSurfaceGatewayStatusCode_WhenMercadoPagoRejects()
    {
        var handler = new RecordingHttpHandler(
            """{"message":"invalid payment method","status":400}""",
            System.Net.HttpStatusCode.BadRequest);
        var sut = CreateAdapterWithHandler(handler);

        var act = () => sut.CreateOrderPaymentAsync(CreatePixRequest());

        var exception = (await act.Should().ThrowAsync<HttpRequestException>()).Which;
        exception.StatusCode.Should().Be(System.Net.HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldSurfaceTheErrorCode_WhenMercadoPagoReturnsOrderInconsistentState()
    {
        var handler = new RecordingHttpHandler(
            """
            {"errors":[{"code":"order_inconsistent_state","message":"Order is in an inconsistent state and cannot be processed. Use a different idempotency key and try again."}]}
            """,
            System.Net.HttpStatusCode.Conflict);
        var sut = CreateAdapterWithHandler(handler);

        var act = () => sut.CreateOrderPaymentAsync(CreatePixRequest());

        var exception = (await act.Should().ThrowAsync<MercadoPagoOrderConflictException>()).Which;
        exception.Code.Should().Be("order_inconsistent_state");
        exception.StatusCode.Should().Be(System.Net.HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldFallBackToGenericConflict_WhenThe409BodyHasNoErrorCode()
    {
        var handler = new RecordingHttpHandler(
            """{"message":"conflict"}""",
            System.Net.HttpStatusCode.Conflict);
        var sut = CreateAdapterWithHandler(handler);

        var act = () => sut.CreateOrderPaymentAsync(CreatePixRequest());

        var exception = (await act.Should().ThrowAsync<HttpRequestException>()).Which;
        exception.Should().NotBeOfType<MercadoPagoOrderConflictException>();
        exception.StatusCode.Should().Be(System.Net.HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldNotLeakCredentialsOnTheSharedHttpClient()
    {
        // O adapter é um cliente tipado compartilhado pelo container: escrever token/endereço no
        // HttpClient vazaria credenciais entre lojas e cobranças concorrentes.
        var client = new HttpClient(new RecordingHttpHandler(PixOrderResponseJson()));
        var sut = new MercadoPagoCheckoutAdapter(
            client,
            Options.Create(new MercadoPagoOptions { AccessToken = "TEST-ACCESS-TOKEN" }),
            Mock.Of<IEncryptionService>(),
            _db,
            CreateSystemParameters(),
            Mock.Of<ILogger<MercadoPagoCheckoutAdapter>>());

        await sut.CreateOrderPaymentAsync(CreatePixRequest());

        client.DefaultRequestHeaders.Authorization.Should().BeNull();
        client.DefaultRequestHeaders.Contains("X-Idempotency-Key").Should().BeFalse();
        client.BaseAddress.Should().BeNull();
    }

    [Fact]
    public async Task GetOrderDetailsAsync_ShouldReadPixDataFromTheTransactionPaymentMethod()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler);

        var details = await sut.GetOrderDetailsAsync("ORDTST01ABC123");

        handler.RequestMethod.Should().Be(HttpMethod.Get);
        handler.RequestPath.Should().Be("/v1/orders/ORDTST01ABC123");

        details.OrderId.Should().Be("ORDTST01ABC123");
        details.Status.Should().Be("pending");
        details.Amount.Should().Be(99.90m);
        details.CurrencyId.Should().Be("BRL");
        details.ExternalReference.Should().Be("charge-1");
        details.QrCode.Should().Be("000201-QR-CODE");
        details.QrCodeBase64.Should().Be("iVBORw0KGgo=");
        details.TicketUrl.Should().Be("https://mercadopago.test/ticket");
        details.ExpiresAtUtc.Should().Be(new DateTime(2026, 12, 1, 15, 0, 0, DateTimeKind.Utc));
    }

    [Fact]
    public async Task GetOrderDetailsAsync_ShouldSurfaceStatusCode_WhenOrderIsUnknown()
    {
        var handler = new RecordingHttpHandler(
            """{"message":"order not found"}""",
            System.Net.HttpStatusCode.NotFound);
        var sut = CreateAdapterWithHandler(handler);

        var act = () => sut.GetOrderDetailsAsync("ORDFANTASMA");

        var exception = (await act.Should().ThrowAsync<HttpRequestException>()).Which;
        exception.StatusCode.Should().Be(System.Net.HttpStatusCode.NotFound);
    }

    /// <summary>
    /// A order de teste existe só no ambiente de teste: o id dá 404 sob o token de produção e o
    /// token de teste dá 404 no id de produção. A flag de sandbox decide qual credencial vai no
    /// header — nunca as duas, nunca a de produção no lugar da de teste.
    /// </summary>
    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldUseTheSandboxAccessToken_WhenSandboxIsRequested()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(
            handler,
            accessToken: "PROD-ACCESS-TOKEN",
            sandboxAccessToken: "SANDBOX-ACCESS-TOKEN");

        await sut.CreateOrderPaymentAsync(CreatePixRequest(), useSandbox: true);

        handler.AuthorizationScheme.Should().Be("Bearer");
        handler.AuthorizationParameter.Should().Be("SANDBOX-ACCESS-TOKEN");
    }

    [Fact]
    public async Task GetOrderDetailsAsync_ShouldUseTheSandboxAccessToken_WhenSandboxIsRequested()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(
            handler,
            accessToken: "PROD-ACCESS-TOKEN",
            sandboxAccessToken: "SANDBOX-ACCESS-TOKEN");

        await sut.GetOrderDetailsAsync("ORDTST01ABC123", useSandbox: true);

        handler.AuthorizationParameter.Should().Be("SANDBOX-ACCESS-TOKEN");
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldKeepUsingTheProductionToken_WhenSandboxIsNotRequested()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(
            handler,
            accessToken: "PROD-ACCESS-TOKEN",
            sandboxAccessToken: "SANDBOX-ACCESS-TOKEN");

        await sut.CreateOrderPaymentAsync(CreatePixRequest(), useSandbox: false);

        handler.AuthorizationParameter.Should().Be("PROD-ACCESS-TOKEN");
    }

    /// <summary>
    /// Mesmo com <c>AllowSimulation</c> desligado e token de produção configurado, a falta da
    /// credencial de teste derruba a operação: cair no token de produção cobraria dinheiro real em
    /// um teste, e simular esconderia a configuração incompleta.
    /// </summary>
    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldNotFallBackToTheProductionToken_WhenTheSandboxTokenIsMissing()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler, accessToken: "PROD-ACCESS-TOKEN");

        var act = () => sut.CreateOrderPaymentAsync(CreatePixRequest(), useSandbox: true);

        await act.Should().ThrowAsync<InvalidOperationException>();
        handler.RequestMethod.Should().BeNull("nada pode ser enviado ao gateway sem credencial de teste");
    }

    [Fact]
    public async Task GetOrderDetailsAsync_ShouldNotFallBackToTheProductionToken_WhenTheSandboxTokenIsMissing()
    {
        var handler = new RecordingHttpHandler(PixOrderResponseJson());
        var sut = CreateAdapterWithHandler(handler, accessToken: "PROD-ACCESS-TOKEN");

        var act = () => sut.GetOrderDetailsAsync("ORDTST01ABC123", useSandbox: true);

        await act.Should().ThrowAsync<InvalidOperationException>();
        handler.RequestMethod.Should().BeNull();
    }

    /// <summary>
    /// Cancelamento do PIX: <c>POST /v1/orders/{id}/cancel</c> só é aceito com a order em
    /// <c>action_required</c>, e o corpo do 2xx não traz os campos normalizados — o estado que o
    /// reconciliador aplica é o do <c>GET</c> seguinte.
    /// </summary>
    [Fact]
    public async Task CancelOrderAsync_ShouldThrow_WhenAccessTokenMissingAndSimulationDisabled()
    {
        var sut = CreateAdapter(allowSimulation: false);

        var act = () => sut.CancelOrderAsync("ORDTSTCANCEL");

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    [Fact]
    public async Task CancelOrderAsync_ShouldReturnSimulatedCancellation_WhenSimulationEnabled()
    {
        var sut = CreateAdapter(allowSimulation: true);

        var details = await sut.CancelOrderAsync("ORDTSTCANCEL");

        details.OrderId.Should().Be("ORDTSTCANCEL");
        details.Status.Should().Be("cancelled", "o simulado precisa cancelar, não aprovar como o GET simulado faz");
        details.PaymentMethodId.Should().Be("pix");
        details.PaymentTypeId.Should().Be("bank_transfer");
        details.IsSimulated.Should().BeTrue();
    }

    [Fact]
    public async Task CancelOrderAsync_ShouldSendAUniqueIdempotencyKey_AndReturnTheFollowingGet()
    {
        var handler = new SequenceHttpHandler(
            new RecordedResponse("""{"id":"ORDTSTCANCEL","status":"cancelled"}"""),
            new RecordedResponse(CancelledPixOrderJson()));
        var sut = CreateAdapterWithHandler(handler);

        var details = await sut.CancelOrderAsync("ORDTSTCANCEL");

        handler.Requests.Should().HaveCount(2);
        handler.Requests[0].Method.Should().Be(HttpMethod.Post);
        handler.Requests[0].Path.Should().Be("/v1/orders/ORDTSTCANCEL/cancel");
        handler.Requests[0].AuthorizationParameter.Should().Be("TEST-ACCESS-TOKEN");
        handler.Requests[0].IdempotencyKey.Should().MatchRegex(
            "^cancel-[0-9a-f]{32}$",
            "a Orders API exige X-Idempotency-Key no cancelamento (sem ele responde 400 empty_required_header)");

        handler.Requests[1].Method.Should().Be(HttpMethod.Get);
        handler.Requests[1].Path.Should().Be("/v1/orders/ORDTSTCANCEL");
        handler.Requests[1].IdempotencyKey.Should().BeNull("o GET de acompanhamento não leva chave de idempotência");

        details.Status.Should().Be("cancelled", "o retrato aplicável é o do GET, não o corpo do cancelamento");
        details.StatusDetail.Should().Be("cancelled_by_user");
        details.PaymentMethodId.Should().Be("pix");
        details.PaymentTypeId.Should().Be("bank_transfer");
    }

    [Fact]
    public async Task CancelOrderAsync_ShouldRotateTheIdempotencyKey_BetweenAttempts()
    {
        // Chave nova por tentativa: se a primeira resposta se perdeu, a retentativa é uma operação
        // nova e converge pelo caminho `order_already_canceled` -> GET, em vez de reproduzir um
        // resultado preso na chave fixa.
        var handler = new SequenceHttpHandler(
            new RecordedResponse("""{"id":"ORDTSTCANCEL","status":"cancelled"}"""),
            new RecordedResponse(CancelledPixOrderJson()),
            new RecordedResponse("""{"id":"ORDTSTCANCEL","status":"cancelled"}"""),
            new RecordedResponse(CancelledPixOrderJson()));
        var sut = CreateAdapterWithHandler(handler);

        await sut.CancelOrderAsync("ORDTSTCANCEL");
        await sut.CancelOrderAsync("ORDTSTCANCEL");

        var firstKey = handler.Requests[0].IdempotencyKey;
        var secondKey = handler.Requests[2].IdempotencyKey;
        firstKey.Should().NotBeNullOrWhiteSpace();
        secondKey.Should().NotBeNullOrWhiteSpace();
        secondKey.Should().NotBe(firstKey);
    }

    [Theory]
    [InlineData("order_already_canceled")]
    [InlineData("cannot_cancel_order")]
    public async Task CancelOrderAsync_ShouldFallThroughToTheGet_WhenTheGatewayRefusesTerminally(string code)
    {
        // `order_already_canceled` é idempotência e `cannot_cancel_order` geralmente significa que
        // o PIX já foi pago: nos dois casos o GET diz a verdade e um 409 esconderia da tela que a
        // cobrança pode estar paga.
        var handler = new SequenceHttpHandler(
            new RecordedResponse(
                $$"""{"errors":[{"code":"{{code}}","message":"refused"}]}""",
                System.Net.HttpStatusCode.Conflict),
            new RecordedResponse(CancelledPixOrderJson()));
        var sut = CreateAdapterWithHandler(handler);

        var details = await sut.CancelOrderAsync("ORDTSTCANCEL");

        details.Status.Should().Be("cancelled");
        handler.Requests.Should().HaveCount(2, "a recusa terminal ainda é respondida pelo GET");
    }

    [Fact]
    public async Task CancelOrderAsync_ShouldRevealThePayment_WhenTheOrderWasAlreadyPaid()
    {
        var handler = new SequenceHttpHandler(
            new RecordedResponse(
                """{"errors":[{"code":"cannot_cancel_order","message":"paid"}]}""",
                System.Net.HttpStatusCode.Conflict),
            new RecordedResponse(ApprovedOrderJson(amount: "100.00", paidAmount: "100.00")));
        var sut = CreateAdapterWithHandler(handler);

        var details = await sut.CancelOrderAsync("ORDA1B2C3D4");

        details.Status.Should().Be("approved",
            "a order já paga precisa chegar ao reconciliador para a cobrança virar paga em vez de ser liberada");
        details.Amount.Should().Be(100.00m);
    }

    [Fact]
    public async Task CancelOrderAsync_ShouldThrowConflictWithTheCode_ForAnyOther409()
    {
        var handler = new SequenceHttpHandler(
            new RecordedResponse(
                """{"errors":[{"code":"order_locked","message":"locked"}]}""",
                System.Net.HttpStatusCode.Conflict));
        var sut = CreateAdapterWithHandler(handler);

        var act = () => sut.CancelOrderAsync("ORDTSTCANCEL");

        var exception = (await act.Should().ThrowAsync<MercadoPagoOrderConflictException>()).Which;
        exception.Code.Should().Be("order_locked");
        exception.StatusCode.Should().Be(System.Net.HttpStatusCode.Conflict);
        handler.Requests.Should().HaveCount(1,
            "conflito real não vira sucesso: a tela não pode liberar o cartão com o PIX possivelmente vivo");
    }

    [Fact]
    public async Task CancelOrderAsync_ShouldUseTheSyntheticCode_WhenThe409BodyHasNoCode()
    {
        var handler = new SequenceHttpHandler(
            new RecordedResponse("""{"message":"conflict"}""", System.Net.HttpStatusCode.Conflict));
        var sut = CreateAdapterWithHandler(handler);

        var act = () => sut.CancelOrderAsync("ORDTSTCANCEL");

        var exception = (await act.Should().ThrowAsync<MercadoPagoOrderConflictException>()).Which;
        exception.Code.Should().Be("order_conflict",
            "tratar um conflito sem código como sucesso trocaria a tela com o PIX possivelmente vivo");
    }

    [Fact]
    public async Task CancelOrderAsync_ShouldSurfaceTheStatusCode_WhenTheGatewayFailsTransiently()
    {
        var handler = new SequenceHttpHandler(
            new RecordedResponse("""{"message":"unavailable"}""", System.Net.HttpStatusCode.ServiceUnavailable));
        var sut = CreateAdapterWithHandler(handler);

        var act = () => sut.CancelOrderAsync("ORDTSTCANCEL");

        var exception = (await act.Should().ThrowAsync<HttpRequestException>()).Which;
        exception.StatusCode.Should().Be(System.Net.HttpStatusCode.ServiceUnavailable);
        exception.Should().NotBeOfType<MercadoPagoOrderConflictException>();
        handler.Requests.Should().HaveCount(1);
    }

    [Fact]
    public async Task CreateOrderPaymentAsync_ShouldPreferThePaidAmount_WhenTheOrderIsApproved()
    {
        var handler = new RecordingHttpHandler(ApprovedOrderJson(amount: "100.00", paidAmount: "90.00"));
        var sut = CreateAdapterWithHandler(handler);

        var result = await sut.CreateOrderPaymentAsync(CreatePixRequest());

        result.Status.Should().Be("approved");
        result.Amount.Should().Be(90.00m,
            "no pagamento aprovado o valor que precisa casar com a cobrança é o realmente pago (`paid_amount`)");
        result.CurrencyId.Should().Be("BRL", "a moeda vem do `country_code` da order, que não devolve `currency_id`");
    }

    [Theory]
    [InlineData("in_review")]
    [InlineData("pending_review_manual")]
    public async Task GetOrderDetailsAsync_ShouldKeepAntifraudReviewAsPending(string reviewStatus)
    {
        var handler = new RecordingHttpHandler(StatusOnlyOrderJson(reviewStatus));
        var sut = CreateAdapterWithHandler(handler);

        var details = await sut.GetOrderDetailsAsync("ORDREVIEW01");

        details.Status.Should().Be("pending",
            "`in_review`/`pending_review_manual` são análise antifraude: o pagamento ainda pode ser aprovado");
    }

    [Fact]
    public async Task GetOrderDetailsAsync_ShouldKeepTheChargeApproved_WhenTheOrderIsPartiallyRefunded()
    {
        var handler = new RecordingHttpHandler(PartiallyRefundedOrderJson());
        var sut = CreateAdapterWithHandler(handler);

        var details = await sut.GetOrderDetailsAsync("ORDPARTIAL01");

        details.Status.Should().Be("approved",
            "`processed`/`partially_refunded` é pagamento concluído com reembolso parcial, não estorno do ciclo");
        details.StatusDetail.Should().Be("partially_refunded");
    }

    [Fact]
    public async Task GetOrderDetailsAsync_ShouldNotAssumeBrl_WhenTheOrderComesFromAnotherCountry()
    {
        var handler = new RecordingHttpHandler(ApprovedOrderJson(amount: "100.00", paidAmount: "100.00", countryCode: "ARG"));
        var sut = CreateAdapterWithHandler(handler);

        var details = await sut.GetOrderDetailsAsync("ORDA1B2C3D4");

        details.CurrencyId.Should().BeNull(
            "moeda desconhecida não pode ser presumida BRL: o reconciler recusa pagamento sem moeda");
    }

    [Fact]
    public async Task CreateCheckoutAsync_ShouldKeepSendingTheNotificationUrl_OnTheLegacyPreferencePath()
    {
        var handler = new RecordingHttpHandler(PreferenceResponseJson());
        var sut = CreateAdapterWithHandler(handler, notificationUrl: "https://api.urbeat.test/api/webhooks/mercadopago");

        await sut.CreateCheckoutAsync(CreateCheckoutRequest(), storeId: null);

        handler.RequestPath.Should().Be("/checkout/preferences");
        using var body = JsonDocument.Parse(handler.RequestBody!);
        body.RootElement.GetProperty("notification_url").GetString()
            .Should().Be("https://api.urbeat.test/api/webhooks/mercadopago",
                "a API legada de preferências ainda aceita e exige a notificação para o checkout da loja");
    }

    private static MercadoPagoOrderPaymentRequest CreatePixRequest() => new()
    {
        Amount = 99.90m,
        Description = "Assinatura mensal - Plano Pro",
        ExternalReference = "charge-1",
        PayerEmail = "lojista@teste.com",
        PayerFirstName = "Ana",
        PayerLastName = "Souza",
        PayerCpf = "12345678909",
        PaymentMethodId = "pix",
        PaymentTypeId = "bank_transfer",
        IdempotencyKey = "sub-charge:pix-1"
    };

    private static string PixOrderResponseJson() =>
        """
        {
          "id": "ORDTST01ABC123",
          "type": "online",
          "processing_mode": "automatic",
          "external_reference": "charge-1",
          "total_amount": "99.90",
          "country_code": "BRA",
          "status": "action_required",
          "status_detail": "waiting_transfer",
          "transactions": {
            "payments": [
              {
                "id": "PAY01JS2V6",
                "status": "action_required",
                "status_detail": "pending_waiting_transfer",
                "amount": "99.90",
                "paid_amount": "0.00",
                "date_of_expiration": "2026-12-01T12:00:00.000-03:00",
                "payment_method": {
                  "id": "pix",
                  "type": "bank_transfer",
                  "qr_code": "000201-QR-CODE",
                  "qr_code_base64": "iVBORw0KGgo=",
                  "ticket_url": "https://mercadopago.test/ticket"
                }
              }
            ]
          }
        }
        """;

    /// <summary>
    /// Order PIX que não devolve <c>date_of_expiration</c>: força o fallback local de vencimento,
    /// que precisa acompanhar a duração configurada em <c>expiration_time</c>.
    /// </summary>
    private static string PixOrderResponseWithoutExpirationJson() =>
        """
        {
          "id": "ORDTST01ABC123",
          "type": "online",
          "processing_mode": "automatic",
          "external_reference": "charge-1",
          "total_amount": "99.90",
          "country_code": "BRA",
          "status": "action_required",
          "status_detail": "waiting_transfer",
          "transactions": {
            "payments": [
              {
                "id": "PAY01JS2V6",
                "status": "action_required",
                "status_detail": "pending_waiting_transfer",
                "amount": "99.90",
                "paid_amount": "0.00",
                "payment_method": {
                  "id": "pix",
                  "type": "bank_transfer",
                  "qr_code": "000201-QR-CODE",
                  "qr_code_base64": "iVBORw0KGgo=",
                  "ticket_url": "https://mercadopago.test/ticket"
                }
              }
            ]
          }
        }
        """;

    private static string CardOrderResponseJson() =>
        """
        {
          "id": "01JC1CARDORDER",
          "type": "online",
          "external_reference": "charge-2",
          "total_amount": "990.00",
          "country_code": "BRA",
          "status": "processed",
          "status_detail": "accredited",
          "transactions": {
            "payments": [
              {
                "id": "PAY01JC1CARD",
                "status": "accredited",
                "status_detail": "accredited",
                "amount": "990.00",
                "paid_amount": "990.00",
                "payment_method": {
                  "id": "visa",
                  "type": "credit_card"
                }
              }
            ]
          }
        }
        """;

    /// <summary>
    /// Order aprovada com `amount` e `paid_amount` divergentes (desconto aplicado na cobrança) e
    /// sem `currency_id` — a resposta real da Orders API só traz `country_code`.
    /// </summary>
    private static string ApprovedOrderJson(string amount, string paidAmount, string countryCode = "BRA") =>
        $$"""
        {
          "id": "ORDA1B2C3D4",
          "type": "online",
          "external_reference": "charge-2",
          "total_amount": "{{amount}}",
          "country_code": "{{countryCode}}",
          "status": "processed",
          "status_detail": "accredited",
          "transactions": {
            "payments": [
              {
                "id": "PAY01APPROVED",
                "status": "accredited",
                "status_detail": "accredited",
                "amount": "{{amount}}",
                "paid_amount": "{{paidAmount}}",
                "payment_method": {
                  "id": "visa",
                  "type": "credit_card"
                }
              }
            ]
          }
        }
        """;

    /// <summary>
    /// Order sem status na transação: o valor do status da order é o que normaliza.
    /// </summary>
    private static string StatusOnlyOrderJson(string rawStatus) =>
        $$"""
        {
          "id": "ORDREVIEW01",
          "type": "online",
          "total_amount": "99.90",
          "country_code": "BRA",
          "status": "{{rawStatus}}",
          "status_detail": "{{rawStatus}}",
          "transactions": {
            "payments": [
              {
                "id": "PAY01REVIEW",
                "amount": "99.90",
                "paid_amount": "0.00"
              }
            ]
          }
        }
        """;

    private static string PartiallyRefundedOrderJson() =>
        """
        {
          "id": "ORDPARTIAL01",
          "type": "online",
          "total_amount": "99.90",
          "country_code": "BRA",
          "status": "processed",
          "status_detail": "partially_refunded",
          "transactions": {
            "payments": [
              {
                "id": "PAY01PARTIAL",
                "status": "processed",
                "status_detail": "partially_refunded",
                "amount": "99.90",
                "paid_amount": "99.90"
              }
            ]
          }
        }
        """;

    private static string CancelledPixOrderJson() =>
        """
        {
          "id": "ORDTSTCANCEL",
          "status": "cancelled",
          "status_detail": "cancelled_by_user",
          "total_amount": "99.90",
          "currency": "BRL",
          "external_reference": "sub-charge:charge-1",
          "transactions": {
            "payments": [
              {
                "id": "PAYCANCEL01",
                "status": "cancelled",
                "status_detail": "cancelled_by_user",
                "amount": "99.90",
                "currency_id": "BRL",
                "payment_method": {
                  "id": "pix",
                  "type": "bank_transfer"
                },
                "date_of_expiration": "2026-12-01T12:00:00.000-03:00"
              }
            ]
          }
        }
        """;

    private static string PreferenceResponseJson() =>
        """
        {
          "id": "pref_123456789",
          "init_point": "https://www.mercadopago.test/checkout/v1/redirect?pref_id=pref_123456789",
          "sandbox_init_point": "https://sandbox.mercadopago.test/checkout/v1/redirect?pref_id=pref_123456789"
        }
        """;

    private MercadoPagoCheckoutAdapter CreateAdapterWithHandler(
        HttpMessageHandler handler,
        string accessToken = "TEST-ACCESS-TOKEN",
        string? notificationUrl = null,
        int pixExpirationMinutes = 0,
        ISystemParameterService? systemParameters = null,
        string sandboxAccessToken = "")
    {
        var options = Options.Create(new MercadoPagoOptions
        {
            AccessToken = accessToken,
            SandboxAccessToken = sandboxAccessToken,
            AllowSimulation = false,
            NotificationUrl = notificationUrl,
            PixExpirationMinutes = pixExpirationMinutes
        });

        return new MercadoPagoCheckoutAdapter(
            new HttpClient(handler),
            options,
            Mock.Of<IEncryptionService>(),
            _db,
            systemParameters ?? CreateSystemParameters(),
            Mock.Of<ILogger<MercadoPagoCheckoutAdapter>>());
    }

    private static MercadoPagoCheckoutCreateRequest CreateCheckoutRequest()
    {
        return new MercadoPagoCheckoutCreateRequest
        {
            ExternalReference = "order-1",
            PayerEmail = "cliente@teste.com",
            Items =
            [
                new MercadoPagoCheckoutItem
                {
                    Title = "Pizza",
                    Quantity = 1,
                    UnitPrice = 10m
                }
            ]
        };
    }

    private MercadoPagoCheckoutAdapter CreateAdapter(
        bool allowSimulation,
        int pixExpirationMinutes = 0,
        ISystemParameterService? systemParameters = null)
    {
        var options = Options.Create(new MercadoPagoOptions
        {
            AccessToken = string.Empty,
            AllowSimulation = allowSimulation,
            PixExpirationMinutes = pixExpirationMinutes
        });

        return new MercadoPagoCheckoutAdapter(
            new HttpClient(),
            options,
            Mock.Of<IEncryptionService>(),
            _db,
            systemParameters ?? CreateSystemParameters(),
            Mock.Of<ILogger<MercadoPagoCheckoutAdapter>>());
    }

    /// <summary>
    /// <c>ISystemParameterService</c> é assíncrono; um <c>Mock.Of</c> puro devolveria
    /// <c>null</c> para <c>Task&lt;string&gt;</c> e quebraria todo o adapter nos testes.
    /// </summary>
    private static ISystemParameterService CreateSystemParameters(string value = "")
    {
        var mock = new Mock<ISystemParameterService>();
        mock.Setup(x => x.GetValueAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(value);
        return mock.Object;
    }

    /// <summary>Captura a requisição enviada ao Mercado Pago sem tocar a rede.</summary>
    private sealed class RecordingHttpHandler : HttpMessageHandler
    {
        private readonly string _responseBody;
        private readonly System.Net.HttpStatusCode _statusCode;

        public RecordingHttpHandler(string responseBody, System.Net.HttpStatusCode statusCode = System.Net.HttpStatusCode.OK)
        {
            _responseBody = responseBody;
            _statusCode = statusCode;
        }

        public HttpMethod? RequestMethod { get; private set; }

        public string? RequestPath { get; private set; }

        public string? AuthorizationScheme { get; private set; }

        public string? AuthorizationParameter { get; private set; }

        public string? IdempotencyKey { get; private set; }

        public string? RequestBody { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            RequestMethod = request.Method;
            RequestPath = request.RequestUri?.AbsolutePath;
            AuthorizationScheme = request.Headers.Authorization?.Scheme;
            AuthorizationParameter = request.Headers.Authorization?.Parameter;
            IdempotencyKey = request.Headers.TryGetValues("X-Idempotency-Key", out var values)
                ? values.Single()
                : null;
            RequestBody = request.Content is null
                ? null
                : await request.Content.ReadAsStringAsync(cancellationToken);

            return new HttpResponseMessage(_statusCode)
            {
                Content = new StringContent(_responseBody, System.Text.Encoding.UTF8, "application/json")
            };
        }
    }

    private sealed record RecordedResponse(
        string Body,
        System.Net.HttpStatusCode StatusCode = System.Net.HttpStatusCode.OK);

    private sealed record RecordedRequest(
        HttpMethod Method,
        string? Path,
        string? AuthorizationParameter,
        string? IdempotencyKey);

    /// <summary>
    /// Cancelar o PIX gasta duas requisições (o <c>POST /cancel</c> e o <c>GET</c> que traz o estado
    /// aplicável), então o handler precisa de uma fila: <see cref="RecordingHttpHandler"/> devolve
    /// sempre a mesma resposta e não distingue o cancelamento da consulta.
    /// </summary>
    private sealed class SequenceHttpHandler : HttpMessageHandler
    {
        private readonly Queue<RecordedResponse> _responses;

        public SequenceHttpHandler(params RecordedResponse[] responses)
        {
            _responses = new Queue<RecordedResponse>(responses);
        }

        public List<RecordedRequest> Requests { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            Requests.Add(new RecordedRequest(
                request.Method,
                request.RequestUri?.AbsolutePath,
                request.Headers.Authorization?.Parameter,
                request.Headers.TryGetValues("X-Idempotency-Key", out var values) ? values.Single() : null));

            if (_responses.Count == 0)
            {
                throw new InvalidOperationException(
                    $"Unexpected request {request.Method} {request.RequestUri}: no queued response.");
            }

            var response = _responses.Dequeue();
            return Task.FromResult(new HttpResponseMessage(response.StatusCode)
            {
                Content = new StringContent(response.Body, System.Text.Encoding.UTF8, "application/json")
            });
        }
    }
}
