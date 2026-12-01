using System.Globalization;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Urbeat.Infrastructure.Services.Payments;

public sealed class MercadoPagoCheckoutAdapter : IMercadoPagoCheckoutAdapter
{
    private readonly HttpClient _httpClient;
    private readonly MercadoPagoOptions _options;
    private readonly IEncryptionService _encryptionService;
    private readonly Urbeat.Infrastructure.Persistence.ApplicationDbContext _dbContext;

    public MercadoPagoCheckoutAdapter(
        HttpClient httpClient,
        IOptions<MercadoPagoOptions> options,
        IEncryptionService encryptionService,
        Urbeat.Infrastructure.Persistence.ApplicationDbContext dbContext)
    {
        _httpClient = httpClient;
        _options = options.Value;
        _encryptionService = encryptionService;
        _dbContext = dbContext;
    }

    private async Task<string> ResolveAccessTokenAsync(Guid? storeId)
    {
        if (storeId.HasValue)
        {
            var config = await _dbContext.StorePaymentGatewayConfigs
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    x => x.StoreId == storeId.Value && x.Gateway == PaymentGateway.MercadoPago && x.IsActive);

            if (config is not null && !string.IsNullOrWhiteSpace(config.EncryptedAccessToken))
            {
                return _encryptionService.Decrypt(config.EncryptedAccessToken);
            }
        }

        return _options.AccessToken;
    }

    /// <summary>
    /// Guards the fake/simulated gateway paths. When no access token is configured and simulation
    /// has not been explicitly enabled, the adapter must fail instead of silently returning a fake
    /// approved payment or checkout, so a production misconfiguration can never be mistaken for a
    /// real gateway response.
    /// </summary>
    private void EnsureSimulationAllowed()
    {
        if (!_options.AllowSimulation)
        {
            throw new InvalidOperationException(
                "Mercado Pago access token is not configured. Refusing to simulate a payment response because " +
                "MercadoPago:AllowSimulation is disabled.");
        }
    }

    private async Task<string?> ResolveNotificationUrlAsync(Guid? storeId)
    {
        if (storeId.HasValue)
        {
            var config = await _dbContext.StorePaymentGatewayConfigs
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    x => x.StoreId == storeId.Value && x.Gateway == PaymentGateway.MercadoPago && x.IsActive);

            if (config is not null && !string.IsNullOrWhiteSpace(config.EncryptedNotificationUrl))
            {
                return _encryptionService.Decrypt(config.EncryptedNotificationUrl);
            }
        }

        return _options.NotificationUrl;
    }

    public async Task<MercadoPagoCheckoutCreateResponse> CreateCheckoutAsync(
        MercadoPagoCheckoutCreateRequest request,
        Guid? storeId = null,
        CancellationToken cancellationToken = default)
    {
        var accessToken = await ResolveAccessTokenAsync(storeId);
        var notificationUrl = await ResolveNotificationUrlAsync(storeId);

        if (string.IsNullOrWhiteSpace(accessToken))
        {
            EnsureSimulationAllowed();

            var fakeId = $"pref_{Guid.NewGuid():N}";
            var fakePayload = JsonSerializer.Serialize(new
            {
                id = fakeId,
                init_point = $"https://www.mercadopago.com.br/checkout/v1/redirect?pref_id={fakeId}",
                sandbox_init_point = $"https://sandbox.mercadopago.com.br/checkout/v1/redirect?pref_id={fakeId}",
                external_reference = request.ExternalReference,
                mode = "fake"
            });

            return new MercadoPagoCheckoutCreateResponse
            {
                TransactionId = fakeId,
                CheckoutUrl = $"https://sandbox.mercadopago.com.br/checkout/v1/redirect?pref_id={fakeId}",
                RawPayload = fakePayload
            };
        }

        _httpClient.BaseAddress = new Uri(_options.BaseUrl);
        _httpClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);

        if (!string.IsNullOrWhiteSpace(request.IdempotencyKey))
        {
            _httpClient.DefaultRequestHeaders.Remove("X-Idempotency-Key");
            _httpClient.DefaultRequestHeaders.Add("X-Idempotency-Key", request.IdempotencyKey);
        }

        var response = await _httpClient.PostAsJsonAsync("/checkout/preferences", new
        {
            external_reference = request.ExternalReference,
            payer = new
            {
                email = request.PayerEmail
            },
            items = request.Items.Select(x => new
            {
                title = x.Title,
                quantity = x.Quantity,
                currency_id = "BRL",
                unit_price = x.UnitPrice
            }),
            notification_url = notificationUrl,
            back_urls = new
            {
                success = _options.SuccessUrl,
                failure = _options.FailureUrl,
                pending = _options.PendingUrl
            },
            auto_return = "approved"
        }, cancellationToken);

        var rawPayload = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"Mercado Pago checkout failed: {response.StatusCode} - {rawPayload}");
        }

        var parsedPayload = JsonSerializer.Deserialize<MercadoPagoPreferenceResponse>(rawPayload, new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true
        }) ?? throw new InvalidOperationException("Mercado Pago response could not be parsed.");

        if (string.IsNullOrWhiteSpace(parsedPayload.Id) || string.IsNullOrWhiteSpace(parsedPayload.InitPoint))
        {
            throw new InvalidOperationException("Mercado Pago response missing required fields.");
        }

        return new MercadoPagoCheckoutCreateResponse
        {
            TransactionId = parsedPayload.Id,
            CheckoutUrl = parsedPayload.InitPoint,
            RawPayload = rawPayload
        };
    }

    public async Task<MercadoPagoPaymentDetails> GetPaymentDetailsAsync(
        string transactionId,
        Guid? storeId = null,
        CancellationToken cancellationToken = default)
    {
        var accessToken = await ResolveAccessTokenAsync(storeId);

        if (string.IsNullOrWhiteSpace(accessToken))
        {
            EnsureSimulationAllowed();

            var fakePayload = JsonSerializer.Serialize(new
            {
                id = transactionId,
                status = "approved",
                mode = "fake"
            });

            return new MercadoPagoPaymentDetails
            {
                TransactionId = transactionId,
                Status = "approved",
                IsSimulated = true,
                RawPayload = fakePayload
            };
        }

        _httpClient.BaseAddress = new Uri(_options.BaseUrl);
        _httpClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);

        var response = await _httpClient.GetAsync($"/v1/payments/{transactionId}", cancellationToken);
        var rawPayload = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"Mercado Pago payment details failed: {response.StatusCode} - {rawPayload}");
        }

        var payload = JsonSerializer.Deserialize<MercadoPagoPaymentLookupResponse>(rawPayload, new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true
        }) ?? throw new InvalidOperationException("Mercado Pago payment response could not be parsed.");

        if (string.IsNullOrWhiteSpace(payload.Id) || string.IsNullOrWhiteSpace(payload.Status))
        {
            throw new InvalidOperationException("Mercado Pago payment response missing required fields.");
        }

        return new MercadoPagoPaymentDetails
        {
            TransactionId = payload.Id,
            Status = payload.Status,
            Amount = payload.TransactionAmount,
            CurrencyId = payload.CurrencyId,
            StatusDetail = payload.StatusDetail,
            ExternalReference = payload.ExternalReference,
            PaymentMethodId = payload.PaymentMethodId,
            PaymentTypeId = payload.PaymentTypeId,
            QrCode = payload.PointOfInteraction?.TransactionData?.QrCode,
            QrCodeBase64 = payload.PointOfInteraction?.TransactionData?.QrCodeBase64,
            TicketUrl = payload.PointOfInteraction?.TransactionData?.TicketUrl,
            // O gateway devolve as datas com offset (ex.: `-03:00`). Deserializar como
            // DateTimeOffset e tomar o instante UTC evita depender do fuso do host, que
            // reinterpretaria o valor como hora local e deslocaria a expiração do PIX.
            DateApprovedUtc = payload.DateApproved?.UtcDateTime,
            ExpiresAtUtc = payload.DateOfExpiration?.UtcDateTime,
            RawPayload = rawPayload
        };
    }

    public async Task<MercadoPagoPaymentResult> CreatePaymentAsync(
        MercadoPagoPaymentCreateRequest request,
        Guid? storeId = null,
        CancellationToken cancellationToken = default)
    {
        var accessToken = await ResolveAccessTokenAsync(storeId);
        var notificationUrl = request.NotificationUrl ?? await ResolveNotificationUrlAsync(storeId);

        if (string.IsNullOrWhiteSpace(accessToken))
        {
            EnsureSimulationAllowed();
            return BuildSimulatedPayment(request);
        }

        _httpClient.BaseAddress = new Uri(_options.BaseUrl);
        _httpClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        _httpClient.DefaultRequestHeaders.Remove("X-Idempotency-Key");
        _httpClient.DefaultRequestHeaders.Add("X-Idempotency-Key", request.IdempotencyKey);

        var payer = new Dictionary<string, object?>
        {
            ["email"] = request.PayerEmail
        };

        if (!string.IsNullOrWhiteSpace(request.PayerFirstName))
        {
            payer["first_name"] = request.PayerFirstName;
        }

        if (!string.IsNullOrWhiteSpace(request.PayerLastName))
        {
            payer["last_name"] = request.PayerLastName;
        }

        if (!string.IsNullOrWhiteSpace(request.PayerCpf))
        {
            payer["identification"] = new Dictionary<string, object?>
            {
                ["type"] = "CPF",
                ["number"] = request.PayerCpf
            };
        }

        var body = new Dictionary<string, object?>
        {
            ["transaction_amount"] = request.Amount,
            ["description"] = request.Description,
            ["external_reference"] = request.ExternalReference,
            ["payment_method_id"] = request.PaymentMethodId,
            ["payer"] = payer
        };

        if (!string.IsNullOrWhiteSpace(notificationUrl))
        {
            body["notification_url"] = notificationUrl;
        }

        if (!string.IsNullOrWhiteSpace(request.PaymentTypeId))
        {
            body["payment_type_id"] = request.PaymentTypeId;
        }

        if (request.DateOfExpirationUtc is DateTime dateOfExpirationUtc)
        {
            // O Mercado Pago espera ISO 8601 com offset; o fuso do negócio é São Paulo.
            body["date_of_expiration"] = FormatSaoPauloOffset(dateOfExpirationUtc);
        }

        if (!string.IsNullOrWhiteSpace(request.Token))
        {
            body["token"] = request.Token;
        }

        if (request.Installments.HasValue)
        {
            body["installments"] = request.Installments.Value;
        }

        if (!string.IsNullOrWhiteSpace(request.IssuerId))
        {
            body["issuer_id"] = request.IssuerId;
        }

        var response = await _httpClient.PostAsJsonAsync("/v1/payments", body, cancellationToken);
        var rawPayload = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            // O status vai no exception para o chamador distinguir recusa (4xx) de
            // indisponibilidade (5xx) ao traduzir a falha para o cliente.
            throw new HttpRequestException(
                $"Mercado Pago payment creation failed: {response.StatusCode} - {rawPayload}",
                inner: null,
                response.StatusCode);
        }

        var payload = JsonSerializer.Deserialize<MercadoPagoPaymentLookupResponse>(rawPayload, new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true
        }) ?? throw new InvalidOperationException("Mercado Pago payment response could not be parsed.");

        if (string.IsNullOrWhiteSpace(payload.Id) || string.IsNullOrWhiteSpace(payload.Status))
        {
            throw new InvalidOperationException("Mercado Pago payment response missing required fields.");
        }

        return new MercadoPagoPaymentResult
        {
            PaymentId = payload.Id,
            Status = payload.Status,
            StatusDetail = payload.StatusDetail,
            PaymentMethodId = payload.PaymentMethodId ?? request.PaymentMethodId,
            PaymentTypeId = payload.PaymentTypeId ?? request.PaymentTypeId,
            Amount = payload.TransactionAmount,
            CurrencyId = payload.CurrencyId,
            QrCode = payload.PointOfInteraction?.TransactionData?.QrCode,
            QrCodeBase64 = payload.PointOfInteraction?.TransactionData?.QrCodeBase64,
            TicketUrl = payload.PointOfInteraction?.TransactionData?.TicketUrl,
            // Mesmo cuidado do detalhe: o instante da expiração do PIX vem com offset do gateway.
            ExpiresAtUtc = payload.DateOfExpiration?.UtcDateTime,
            RawPayload = rawPayload
        };
    }

    /// <summary>
    /// Instante UTC formatado no fuso de São Paulo (<c>yyyy-MM-ddTHH:mm:ss.fff-03:00</c>), como o
    /// <c>date_of_expiration</c> do Mercado Pago exige. O offset sai do <see cref="TimeZoneInfo"/>,
    /// nunca de um deslocamento fixo.
    /// </summary>
    private static string FormatSaoPauloOffset(DateTime utc)
    {
        var utcInstant = DateTime.SpecifyKind(utc, DateTimeKind.Utc);
        var offset = SaoPauloCalendar.TimeZone.GetUtcOffset(utcInstant);
        var localWallClock = DateTime.SpecifyKind(utcInstant.Add(offset), DateTimeKind.Unspecified);

        return new DateTimeOffset(localWallClock, offset)
            .ToString("yyyy-MM-dd'T'HH:mm:ss.fffzzz", CultureInfo.InvariantCulture);
    }

    private static MercadoPagoPaymentResult BuildSimulatedPayment(MercadoPagoPaymentCreateRequest request)
    {
        var isPix = request.IsPix;

        // Id no formato do Mercado Pago (dígitos) mas sem colisão: uma sequência curta colidiria
        // com o índice único de GatewayPaymentId e com o EventKey entre tentativas simuladas.
        var fakeId = $"{Random.Shared.NextInt64(1_000_000_000L, 9_999_999_999L)}";

        var fakePayload = JsonSerializer.Serialize(new
        {
            id = fakeId,
            status = isPix ? "pending" : "approved",
            status_detail = isPix ? "pending_waiting_transfer" : "accredited",
            transaction_amount = request.Amount,
            currency_id = "BRL",
            payment_method_id = request.PaymentMethodId,
            payment_type_id = request.PaymentTypeId,
            external_reference = request.ExternalReference,
            mode = "fake"
        });

        return new MercadoPagoPaymentResult
        {
            PaymentId = fakeId,
            Status = isPix ? "pending" : "approved",
            StatusDetail = isPix ? "pending_waiting_transfer" : "accredited",
            PaymentMethodId = request.PaymentMethodId,
            PaymentTypeId = request.PaymentTypeId,
            Amount = request.Amount,
            CurrencyId = "BRL",
            QrCode = isPix ? $"00020126SIMULADO{request.ExternalReference}" : null,
            QrCodeBase64 = isPix ? SimulatedQrCodeBase64 : null,
            ExpiresAtUtc = isPix ? DateTime.UtcNow.AddHours(24) : null,
            IsSimulated = true,
            RawPayload = fakePayload
        };
    }

    /// <summary>QR Code 1x1 transparente usado só no modo simulado.</summary>
    private const string SimulatedQrCodeBase64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

    private sealed class MercadoPagoPreferenceResponse
    {
        [JsonPropertyName("id")]
        public string? Id { get; init; }

        [JsonPropertyName("init_point")]
        public string? InitPoint { get; init; }
    }

    private sealed class MercadoPagoPaymentLookupResponse
    {
        [JsonPropertyName("id")]
        public string? Id { get; init; }

        [JsonPropertyName("status")]
        public string? Status { get; init; }

        [JsonPropertyName("status_detail")]
        public string? StatusDetail { get; init; }

        [JsonPropertyName("transaction_amount")]
        public decimal? TransactionAmount { get; init; }

        [JsonPropertyName("currency_id")]
        public string? CurrencyId { get; init; }

        [JsonPropertyName("external_reference")]
        public string? ExternalReference { get; init; }

        [JsonPropertyName("payment_method_id")]
        public string? PaymentMethodId { get; init; }

        [JsonPropertyName("payment_type_id")]
        public string? PaymentTypeId { get; init; }

        [JsonPropertyName("date_approved")]
        public DateTimeOffset? DateApproved { get; init; }

        [JsonPropertyName("date_of_expiration")]
        public DateTimeOffset? DateOfExpiration { get; init; }

        [JsonPropertyName("point_of_interaction")]
        public MercadoPagoPointOfInteraction? PointOfInteraction { get; init; }
    }

    private sealed class MercadoPagoPointOfInteraction
    {
        [JsonPropertyName("transaction_data")]
        public MercadoPagoTransactionData? TransactionData { get; init; }
    }

    private sealed class MercadoPagoTransactionData
    {
        [JsonPropertyName("qr_code")]
        public string? QrCode { get; init; }

        [JsonPropertyName("qr_code_base64")]
        public string? QrCodeBase64 { get; init; }

        [JsonPropertyName("ticket_url")]
        public string? TicketUrl { get; init; }
    }
}
