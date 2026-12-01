using System.Text.Json;
using FluentAssertions;
using Urbeat.Application.Interfaces;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Payments;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Moq;

namespace Urbeat.UnitTests.Infrastructure.Services;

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

        var act = () => sut.CreateCheckoutAsync(CreateRequest(), null);

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    [Fact]
    public async Task CreateCheckoutAsync_ShouldReturnFakeCheckout_WhenAccessTokenMissingAndSimulationEnabled()
    {
        var sut = CreateAdapter(allowSimulation: true);

        var result = await sut.CreateCheckoutAsync(CreateRequest(), null);

        result.TransactionId.Should().StartWith("pref_");
        result.CheckoutUrl.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task CreatePaymentAsync_ShouldThrow_WhenAccessTokenMissingAndSimulationDisabled()
    {
        var sut = CreateAdapter(allowSimulation: false);

        var act = () => sut.CreatePaymentAsync(CreatePixRequest(), null);

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    [Fact]
    public async Task CreatePaymentAsync_ShouldReturnSimulatedPendingPix_WhenAccessTokenMissingAndSimulationEnabled()
    {
        var sut = CreateAdapter(allowSimulation: true);

        var result = await sut.CreatePaymentAsync(CreatePixRequest(), null);

        result.Status.Should().Be("pending");
        result.StatusDetail.Should().Be("pending_waiting_transfer");
        result.QrCode.Should().NotBeNullOrWhiteSpace();
        result.QrCodeBase64.Should().NotBeNullOrWhiteSpace();
        result.IsSimulated.Should().BeTrue();
    }

    [Fact]
    public async Task CreatePaymentAsync_ShouldPostPixPayload_WithCpfAndIdempotencyHeader()
    {
        var handler = new RecordingHttpHandler(PixResponseJson());
        var sut = CreateAdapterWithHandler(handler, notificationUrl: "https://api.urbeat.test/api/webhooks/mercadopago");

        var result = await sut.CreatePaymentAsync(CreatePixRequest(), null);

        handler.RequestMethod.Should().Be(HttpMethod.Post);
        handler.RequestPath.Should().Be("/v1/payments");
        handler.AuthorizationScheme.Should().Be("Bearer");
        handler.AuthorizationParameter.Should().Be("TEST-ACCESS-TOKEN");
        handler.IdempotencyKey.Should().Be("sub-charge:pix-1");

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var root = body.RootElement;
        root.GetProperty("transaction_amount").GetDecimal().Should().Be(99.90m);
        root.GetProperty("payment_method_id").GetString().Should().Be("pix");
        root.GetProperty("payment_type_id").GetString().Should().Be("bank_transfer");
        root.GetProperty("external_reference").GetString().Should().Be("charge-1");
        root.GetProperty("notification_url").GetString().Should().Be("https://api.urbeat.test/api/webhooks/mercadopago");
        root.GetProperty("payer").GetProperty("email").GetString().Should().Be("lojista@teste.com");
        root.GetProperty("payer").GetProperty("identification").GetProperty("type").GetString().Should().Be("CPF");
        root.GetProperty("payer").GetProperty("identification").GetProperty("number").GetString().Should().Be("12345678909");
        root.TryGetProperty("token", out _).Should().BeFalse();
        root.TryGetProperty("date_of_expiration", out _).Should().BeFalse("só o PIX leva expiração");

        result.PaymentId.Should().Be("987654321");
        result.Status.Should().Be("pending");
        result.PaymentMethodId.Should().Be("pix");
        result.PaymentTypeId.Should().Be("bank_transfer");
        result.QrCode.Should().Be("000201-QR-CODE");
        result.QrCodeBase64.Should().Be("iVBORw0KGgo=");
        result.TicketUrl.Should().Be("https://mercadopago.test/ticket");
        result.ExpiresAtUtc.Should().Be(
            new DateTime(2026, 12, 1, 15, 0, 0, DateTimeKind.Utc),
            "a data com offset do gateway vira o instante UTC, sem depender do fuso do host");
        result.IsSimulated.Should().BeFalse();
    }

    [Fact]
    public async Task CreatePaymentAsync_ShouldSendPixExpirationInSaoPauloOffset()
    {
        var handler = new RecordingHttpHandler(PixResponseJson());
        var sut = CreateAdapterWithHandler(handler);

        await sut.CreatePaymentAsync(
            CreatePixRequest(dateOfExpirationUtc: new DateTime(2026, 12, 1, 15, 0, 0, DateTimeKind.Utc)),
            null);

        using var body = JsonDocument.Parse(handler.RequestBody!);
        body.RootElement.GetProperty("date_of_expiration").GetString()
            .Should().Be("2026-12-01T12:00:00.000-03:00",
                "o Mercado Pago exige ISO 8601 com offset e o fuso do negócio é São Paulo");
    }

    [Fact]
    public async Task CreatePaymentAsync_ShouldPostCardPayload_WithBrickTokenInstallmentsAndIssuer()
    {
        var handler = new RecordingHttpHandler(CardResponseJson());
        var sut = CreateAdapterWithHandler(handler);

        var result = await sut.CreatePaymentAsync(
            new MercadoPagoPaymentCreateRequest
            {
                Amount = 990m,
                Description = "Assinatura anual - Plano Pro",
                ExternalReference = "charge-2",
                PayerEmail = "lojista@teste.com",
                PaymentMethodId = "visa",
                PaymentTypeId = "credit_card",
                Token = "brick-card-token",
                Installments = 3,
                IssuerId = "310",
                IdempotencyKey = "sub-charge:card-1"
            },
            null);

        handler.IdempotencyKey.Should().Be("sub-charge:card-1");

        using var body = JsonDocument.Parse(handler.RequestBody!);
        var root = body.RootElement;
        root.GetProperty("payment_method_id").GetString().Should().Be("visa");
        root.GetProperty("payment_type_id").GetString().Should().Be("credit_card");
        root.GetProperty("token").GetString().Should().Be("brick-card-token");
        root.GetProperty("installments").GetInt32().Should().Be(3);
        root.GetProperty("issuer_id").GetString().Should().Be("310");
        root.TryGetProperty("notification_url", out _).Should().BeFalse();
        root.TryGetProperty("date_of_expiration", out _).Should().BeFalse();

        result.Status.Should().Be("approved");
        result.PaymentMethodId.Should().Be("visa");
        result.QrCode.Should().BeNull();
    }

    [Fact]
    public async Task CreatePaymentAsync_ShouldSurfaceGatewayStatusCode_WhenMercadoPagoRejects()
    {
        var handler = new RecordingHttpHandler(
            """{"message":"invalid payment method","status":400}""",
            System.Net.HttpStatusCode.BadRequest);
        var sut = CreateAdapterWithHandler(handler);

        var act = () => sut.CreatePaymentAsync(CreatePixRequest(), null);

        var exception = (await act.Should().ThrowAsync<HttpRequestException>()).Which;
        exception.StatusCode.Should().Be(System.Net.HttpStatusCode.BadRequest);
    }

    private static MercadoPagoPaymentCreateRequest CreatePixRequest(DateTime? dateOfExpirationUtc = null) => new()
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
        DateOfExpirationUtc = dateOfExpirationUtc,
        IdempotencyKey = "sub-charge:pix-1"
    };

    private static string PixResponseJson() =>
        """
        {
          "id": "987654321",
          "status": "pending",
          "status_detail": "pending_waiting_transfer",
          "transaction_amount": 99.90,
          "currency_id": "BRL",
          "payment_method_id": "pix",
          "payment_type_id": "bank_transfer",
          "date_of_expiration": "2026-12-01T12:00:00.000-03:00",
          "point_of_interaction": {
            "transaction_data": {
              "qr_code": "000201-QR-CODE",
              "qr_code_base64": "iVBORw0KGgo=",
              "ticket_url": "https://mercadopago.test/ticket"
            }
          }
        }
        """;

    private static string CardResponseJson() =>
        """
        {
          "id": "111222333",
          "status": "approved",
          "status_detail": "accredited",
          "transaction_amount": 990.00,
          "currency_id": "BRL",
          "payment_method_id": "visa",
          "payment_type_id": "credit_card"
        }
        """;

    private MercadoPagoCheckoutAdapter CreateAdapterWithHandler(
        RecordingHttpHandler handler,
        string accessToken = "TEST-ACCESS-TOKEN",
        string? notificationUrl = null)
    {
        var options = Options.Create(new MercadoPagoOptions
        {
            AccessToken = accessToken,
            AllowSimulation = false,
            NotificationUrl = notificationUrl
        });

        return new MercadoPagoCheckoutAdapter(
            new HttpClient(handler),
            options,
            Mock.Of<IEncryptionService>(),
            _db);
    }

    private static MercadoPagoCheckoutCreateRequest CreateRequest()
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

    private MercadoPagoCheckoutAdapter CreateAdapter(bool allowSimulation)
    {
        var options = Options.Create(new MercadoPagoOptions
        {
            AccessToken = string.Empty,
            AllowSimulation = allowSimulation
        });

        return new MercadoPagoCheckoutAdapter(
            new HttpClient(),
            options,
            Mock.Of<IEncryptionService>(),
            _db);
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
}
