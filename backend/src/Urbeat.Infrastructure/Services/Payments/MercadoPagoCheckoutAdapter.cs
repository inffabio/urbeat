using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Urbeat.Application.Interfaces;
using Urbeat.Application.SystemParameters;
using Urbeat.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Urbeat.Infrastructure.Services.Payments;

public sealed class MercadoPagoCheckoutAdapter : IMercadoPagoCheckoutAdapter
{
    private const string StatusApproved = "approved";
    private const string StatusPending = "pending";
    private const string StatusRejected = "rejected";
    private const string StatusCancelled = "cancelled";
    private const string StatusRefunded = "refunded";
    private const string StatusChargedBack = "charged_back";
    private const string PixPaymentMethodId = "pix";
    private const string PixPaymentTypeId = "bank_transfer";
    private const string CurrencyBrl = "BRL";
    private const string OrderAlreadyCanceledCode = "order_already_canceled";
    private const string CannotCancelOrderCode = "cannot_cancel_order";
    private const string OrderConflictCode = "order_conflict";

    private readonly HttpClient _httpClient;
    private readonly MercadoPagoOptions _options;
    private readonly IEncryptionService _encryptionService;
    private readonly Urbeat.Infrastructure.Persistence.ApplicationDbContext _dbContext;
    private readonly ISystemParameterService _systemParameters;
    private readonly ILogger<MercadoPagoCheckoutAdapter> _logger;

    /// <summary>Último valor fora da faixa já registrado, para não repetir o aviso a cada request.</summary>
    private int? _lastLoggedClampedMinutes;

    public MercadoPagoCheckoutAdapter(
        HttpClient httpClient,
        IOptions<MercadoPagoOptions> options,
        IEncryptionService encryptionService,
        Urbeat.Infrastructure.Persistence.ApplicationDbContext dbContext,
        ISystemParameterService systemParameters,
        ILogger<MercadoPagoCheckoutAdapter> logger)
    {
        _httpClient = httpClient;
        _options = options.Value;
        _encryptionService = encryptionService;
        _dbContext = dbContext;
        _systemParameters = systemParameters;
        _logger = logger;
    }

    /// <summary>
    /// Resolve a validade do PIX em cada operação: o dashboard pode alterar
    /// <c>Payment.MercadoPagoPixExpirationMinutes</c> sem deploy, e o
    /// <c>SystemParameterService</c> já entrega o valor com TTL curto. A configuração de ambiente
    /// (<c>MercadoPago:PixExpirationMinutes</c>) permanece como fallback quando a linha não existe
    /// ou a leitura falha; em ambos os casos <c>PixExpirationPolicy</c> limita a faixa aceita pelo
    /// gateway.
    /// </summary>
    private async Task<PixExpirationPolicy.Resolution> ResolvePixExpirationAsync(
        CancellationToken cancellationToken)
    {
        var configured = _options.PixExpirationMinutes;

        try
        {
            var raw = await _systemParameters.GetValueAsync(
                SystemParameterCatalog.MercadoPagoPixExpirationMinutesKey,
                cancellationToken);

            if (int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var fromDatabase))
            {
                configured = fromDatabase;
            }
        }
        catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(
                ex,
                "Falha ao ler {ParameterKey}; usando MercadoPago:PixExpirationMinutes como fallback.",
                SystemParameterCatalog.MercadoPagoPixExpirationMinutesKey);
        }

        var resolution = PixExpirationPolicy.Resolve(configured);
        if (resolution.WasClamped && _lastLoggedClampedMinutes != configured)
        {
            // Só o inteiro de configuração vai para o log; nada de credenciais.
            _logger.LogWarning(
                "PIX expiration {ConfiguredMinutes} is outside the gateway range ({MinimumMinutes}-{MaximumMinutes}); using {EffectiveMinutes} minutes.",
                configured,
                PixExpirationPolicy.GatewayMinimumMinutes,
                PixExpirationPolicy.GatewayMaximumMinutes,
                resolution.FallbackMinutes);
            _lastLoggedClampedMinutes = configured;
        }

        return resolution;
    }

    private async Task<string> ResolveAccessTokenAsync(Guid? storeId, bool sandbox = false)
    {
        if (sandbox)
        {
            return ResolveSandboxAccessToken();
        }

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
    /// Token do ambiente de teste. Nunca cai no token de produção: quando o modo sandbox está ligado
    /// e a credencial de teste falta, a operação falha em vez de cobrar dinheiro real.
    /// </summary>
    private string ResolveSandboxAccessToken()
    {
        if (!string.IsNullOrWhiteSpace(_options.SandboxAccessToken))
        {
            return _options.SandboxAccessToken;
        }

        throw new InvalidOperationException(
            "MercadoPago:SandboxAccessToken is not configured. Refusing to fall back to the production " +
            "access token while sandbox mode is enabled for a seller subscription charge.");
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

    /// <summary>
    /// Monta a requisição com credenciais e idempotência por chamada. O <see cref="HttpClient"/> é
    /// injetado como cliente tipado e compartilhado pelo container, então escrever
    /// <c>BaseAddress</c>/<c>Authorization</c> nele vazaria o token de uma loja (ou o header de
    /// idempotência de outra cobrança) para requisições concorrentes.
    /// </summary>
    private HttpRequestMessage BuildRequest(
        HttpMethod method,
        string path,
        string accessToken,
        string? idempotencyKey,
        HttpContent? content)
    {
        var request = new HttpRequestMessage(method, new Uri(new Uri(_options.BaseUrl), path))
        {
            Content = content
        };

        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        if (!string.IsNullOrWhiteSpace(idempotencyKey))
        {
            request.Headers.TryAddWithoutValidation("X-Idempotency-Key", idempotencyKey);
        }

        return request;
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

        var body = new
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
                currency_id = CurrencyBrl,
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
        };

        using var httpRequest = BuildRequest(
            HttpMethod.Post,
            "/checkout/preferences",
            accessToken,
            request.IdempotencyKey,
            JsonContent.Create(body));

        using var response = await _httpClient.SendAsync(httpRequest, cancellationToken);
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

    /// <summary>
    /// Detalhe de um pagamento da API legada de payments. O status é devolvido cru de propósito:
    /// o caminho de pedido do webhook normaliza com o vocabulário dele
    /// (<c>approved</c>/<c>rejected</c>/<c>cancelled</c>/<c>refunded</c>).
    /// </summary>
    public async Task<MercadoPagoPaymentDetails> GetPaymentDetailsAsync(
        string transactionId,
        Guid? storeId = null,
        bool useSandbox = false,
        CancellationToken cancellationToken = default)
    {
        var accessToken = await ResolveAccessTokenAsync(storeId, useSandbox);

        if (string.IsNullOrWhiteSpace(accessToken))
        {
            EnsureSimulationAllowed();

            var fakePayload = JsonSerializer.Serialize(new
            {
                id = transactionId,
                status = StatusApproved,
                mode = "fake"
            });

            return new MercadoPagoPaymentDetails
            {
                TransactionId = transactionId,
                Status = StatusApproved,
                IsSimulated = true,
                RawPayload = fakePayload
            };
        }

        using var httpRequest = BuildRequest(
            HttpMethod.Get,
            $"/v1/payments/{Uri.EscapeDataString(transactionId)}",
            accessToken,
            idempotencyKey: null,
            content: null);

        using var response = await _httpClient.SendAsync(httpRequest, cancellationToken);
        var rawPayload = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            // O status vai no exception para o webhook distinguir uma recusa terminal de credencial
            // (401/403, que não melhora com retentativa) de uma falha transitória (5xx).
            throw new HttpRequestException(
                $"Mercado Pago payment details failed: {response.StatusCode} - {rawPayload}",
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

    /// <summary>
    /// Cria o pagamento pela Orders API. Diferente da API legada, o valor vai como string em
    /// <c>total_amount</c> e em <c>transactions.payments[].amount</c>; o pagador (e-mail e CPF)
    /// fica no <c>payer</c> do topo, e a descrição também é do topo — o item de pagamento aceita
    /// apenas <c>amount</c>, <c>payment_method</c>, <c>expiration_time</c> e
    /// <c>date_of_expiration</c>. Para PIX o adapter envia <c>expiration_time</c> (duração ISO 8601,
    /// 30 min–30 dias) quando <c>Payment.MercadoPagoPixExpirationMinutes</c> (dashboard) ou
    /// <c>MercadoPago:PixExpirationMinutes</c> (ambiente) está configurado; o nível da
    /// order não é usado porque um <c>expiration_time</c> de order só existe em
    /// <c>processing_mode=manual</c> e aqui o modo é <c>automatic</c>. A criação também não aceita
    /// <c>issuer_id</c> nem <c>notification_url</c>: na Orders API as notificações são configuradas
    /// no painel do Mercado Pago, e mandar campo desconhecido arrisca um 400
    /// <c>unsupported_properties</c>.
    /// </summary>
    public async Task<MercadoPagoOrderPaymentResult> CreateOrderPaymentAsync(
        MercadoPagoOrderPaymentRequest request,
        bool useSandbox = false,
        CancellationToken cancellationToken = default)
    {
        var pixExpiration = await ResolvePixExpirationAsync(cancellationToken);
        var accessToken = await ResolveAccessTokenAsync(storeId: null, sandbox: useSandbox);

        if (string.IsNullOrWhiteSpace(accessToken))
        {
            EnsureSimulationAllowed();
            return BuildSimulatedOrderPayment(request, pixExpiration);
        }

        var amount = FormatAmount(request.Amount);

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
            // O CPF é exigido pelo PIX e vive no payer da order (mesmo contrato da API legada).
            payer["identification"] = new Dictionary<string, object?>
            {
                ["type"] = "CPF",
                ["number"] = request.PayerCpf
            };
        }

        var paymentMethod = new Dictionary<string, object?>
        {
            ["id"] = request.PaymentMethodId
        };

        if (!string.IsNullOrWhiteSpace(request.PaymentTypeId))
        {
            paymentMethod["type"] = request.PaymentTypeId;
        }

        if (!string.IsNullOrWhiteSpace(request.Token))
        {
            paymentMethod["token"] = request.Token;
        }

        if (request.Installments.HasValue)
        {
            paymentMethod["installments"] = request.Installments.Value;
        }

        var transaction = new Dictionary<string, object?>
        {
            ["amount"] = amount,
            ["payment_method"] = paymentMethod
        };

        if (request.IsPix && pixExpiration.SendMinutes is { } pixExpirationMinutes)
        {
            // Irmão de `amount`/`payment_method`: o `expiration_time` de item de pagamento é uma
            // duração ISO 8601. No nível da order o campo só existe em `processing_mode=manual`.
            transaction["expiration_time"] = PixExpirationPolicy.ToIso8601Duration(pixExpirationMinutes);
        }

        var body = new Dictionary<string, object?>
        {
            ["type"] = "online",
            ["processing_mode"] = "automatic",
            ["total_amount"] = amount,
            ["external_reference"] = request.ExternalReference,
            ["payer"] = payer,
            ["transactions"] = new Dictionary<string, object?>
            {
                ["payments"] = new[] { transaction }
            }
        };

        if (!string.IsNullOrWhiteSpace(request.Description))
        {
            body["description"] = request.Description;
        }

        using var httpRequest = BuildRequest(
            HttpMethod.Post,
            "/v1/orders",
            accessToken,
            request.IdempotencyKey,
            JsonContent.Create(body));

        using var response = await _httpClient.SendAsync(httpRequest, cancellationToken);
        var rawPayload = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            // 409 traz o `code` em `errors[0]`: `order_inconsistent_state` significa que a order
            // ficou presa sob a chave de idempotência e o chamador precisa girar a chave para
            // destravar a cobrança.
            var errorCode = response.StatusCode == HttpStatusCode.Conflict
                ? ReadFirstErrorCode(rawPayload)
                : null;

            if (errorCode is not null)
            {
                throw new MercadoPagoOrderConflictException(errorCode, rawPayload);
            }

            // O status vai no exception para o chamador distinguir recusa (4xx) de
            // indisponibilidade (5xx) ao traduzir a falha para o cliente.
            throw new HttpRequestException(
                $"Mercado Pago order creation failed: {response.StatusCode} - {rawPayload}",
                inner: null,
                response.StatusCode);
        }

        var payload = JsonSerializer.Deserialize<MercadoPagoOrderResponse>(rawPayload, new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true
        }) ?? throw new InvalidOperationException("Mercado Pago order response could not be parsed.");

        if (string.IsNullOrWhiteSpace(payload.Id))
        {
            throw new InvalidOperationException("Mercado Pago order response missing required fields.");
        }

        var payment = payload.Transactions?.Payments?.FirstOrDefault();
        var status = NormalizeOrderStatus(payment?.Status, payload.Status, payment?.StatusDetail ?? payload.StatusDetail);

        return new MercadoPagoOrderPaymentResult
        {
            OrderId = payload.Id,
            Status = status,
            StatusDetail = FirstNonEmpty(payment?.StatusDetail, payload.StatusDetail),
            PaymentMethodId = FirstNonEmpty(payment?.PaymentMethod?.Id, request.PaymentMethodId),
            PaymentTypeId = ResolvePaymentTypeId(payment?.PaymentMethod?.Id, payment?.PaymentMethod?.Type, request.PaymentTypeId),
            Amount = ResolveOrderAmount(payment, status, payload.TotalAmount),
            CurrencyId = ResolveOrderCurrency(payment, payload),
            QrCode = payment?.PaymentMethod?.QrCode,
            QrCodeBase64 = payment?.PaymentMethod?.QrCodeBase64,
            TicketUrl = payment?.PaymentMethod?.TicketUrl,
            ExpiresAtUtc = ResolveExpirationUtc(
                payment?.DateOfExpiration,
                payment?.PaymentMethod?.Id,
                pixExpiration.FallbackMinutes),
            RawPayload = rawPayload
        };
    }

    /// <summary>
    /// Lê a order e normaliza o status para o vocabulário da assinatura. O Mercado Pago responde
    /// <c>processed</c>/<c>accredited</c> para pago e <c>action_required</c> para PIX aguardando
    /// transferência; sem esta normalização o reconciler não reconheceria pagamento aprovado.
    /// </summary>
    public async Task<MercadoPagoOrderDetails> GetOrderDetailsAsync(
        string orderId,
        bool useSandbox = false,
        CancellationToken cancellationToken = default)
    {
        var pixExpiration = await ResolvePixExpirationAsync(cancellationToken);
        var accessToken = await ResolveAccessTokenAsync(storeId: null, sandbox: useSandbox);

        if (string.IsNullOrWhiteSpace(accessToken))
        {
            EnsureSimulationAllowed();

            var fakePayload = JsonSerializer.Serialize(new
            {
                id = orderId,
                status = StatusApproved,
                mode = "fake"
            });

            return new MercadoPagoOrderDetails
            {
                OrderId = orderId,
                Status = StatusApproved,
                CurrencyId = CurrencyBrl,
                IsSimulated = true,
                RawPayload = fakePayload
            };
        }

        using var httpRequest = BuildRequest(
            HttpMethod.Get,
            $"/v1/orders/{Uri.EscapeDataString(orderId)}",
            accessToken,
            idempotencyKey: null,
            content: null);

        using var response = await _httpClient.SendAsync(httpRequest, cancellationToken);
        var rawPayload = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            // O status permite ao webhook descartar ids que não são orders (404) sem derrubar a
            // entrega, mantendo 401/403/5xx propagáveis para o Mercado Pago reenviar.
            throw new HttpRequestException(
                $"Mercado Pago order lookup failed: {response.StatusCode} - {rawPayload}",
                inner: null,
                response.StatusCode);
        }

        var payload = JsonSerializer.Deserialize<MercadoPagoOrderResponse>(rawPayload, new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true
        }) ?? throw new InvalidOperationException("Mercado Pago order response could not be parsed.");

        if (string.IsNullOrWhiteSpace(payload.Id))
        {
            throw new InvalidOperationException("Mercado Pago order response missing required fields.");
        }

        var payment = payload.Transactions?.Payments?.FirstOrDefault();
        var paymentMethodId = payment?.PaymentMethod?.Id;
        var status = NormalizeOrderStatus(payment?.Status, payload.Status, payment?.StatusDetail ?? payload.StatusDetail);

        return new MercadoPagoOrderDetails
        {
            OrderId = payload.Id,
            Status = status,
            StatusDetail = FirstNonEmpty(payment?.StatusDetail, payload.StatusDetail),
            Amount = ResolveOrderAmount(payment, status, payload.TotalAmount),
            CurrencyId = ResolveOrderCurrency(payment, payload),
            ExternalReference = payload.ExternalReference,
            PaymentMethodId = paymentMethodId,
            PaymentTypeId = ResolvePaymentTypeId(paymentMethodId, payment?.PaymentMethod?.Type, fallbackTypeId: null),
            QrCode = payment?.PaymentMethod?.QrCode,
            QrCodeBase64 = payment?.PaymentMethod?.QrCodeBase64,
            TicketUrl = payment?.PaymentMethod?.TicketUrl,
            DateApprovedUtc = payment?.DateApproved?.UtcDateTime,
            ExpiresAtUtc = ResolveExpirationUtc(
                payment?.DateOfExpiration,
                paymentMethodId,
                pixExpiration.FallbackMinutes),
            RawPayload = rawPayload
        };
    }

    /// <summary>
    /// Cancela a order e devolve o retrato do <c>GET</c> seguinte. O corpo do <c>2xx</c> do
    /// cancelamento é descartado de propósito: só o <c>GET</c> entrega os campos normalizados
    /// (inclusive a expiração), que é o que o reconciler aplica.
    /// </summary>
    /// <remarks>
    /// O Mercado Pago só cancela order em <c>action_required</c>. Um <c>409</c> com
    /// <c>cannot_cancel_order</c> (já pago) ou <c>order_already_canceled</c> (idempotente) não é
    /// falha: segue para o <c>GET</c>, que revela o estado real. Os demais <c>409</c> viram
    /// <see cref="MercadoPagoOrderConflictException"/> e <c>code</c> ausente recebe o valor
    /// sintético <c>order_conflict</c> — tratar um conflito sem código como sucesso trocaria a
    /// tela para cartão com o PIX possivelmente vivo no gateway.
    /// <para>
    /// O <c>POST</c> de cancelamento exige <c>X-Idempotency-Key</c> (sem ele a Orders API responde
    /// <c>400 empty_required_header</c>). A chave é única por tentativa, não derivada do order id:
    /// cancelar é convergente e uma retentativa depois de uma resposta perdida recebe
    /// <c>order_already_canceled</c>, que já cai no <c>GET</c>. Reutilizar uma chave fixa manteria
    /// o resultado preso na mesma chave mesmo depois de o estado do gateway mudar.
    /// </para>
    /// </remarks>
    public async Task<MercadoPagoOrderDetails> CancelOrderAsync(
        string orderId,
        bool useSandbox = false,
        CancellationToken cancellationToken = default)
    {
        var accessToken = await ResolveAccessTokenAsync(storeId: null, sandbox: useSandbox);

        if (string.IsNullOrWhiteSpace(accessToken))
        {
            EnsureSimulationAllowed();

            // Ramo próprio: o simulado de `GetOrderDetailsAsync` devolve `approved` de propósito
            // (é ele que confirma pagamento nos testes), e reaproveitá-lo faria o cancelamento
            // pagar a cobrança em vez de liberá-la.
            return new MercadoPagoOrderDetails
            {
                OrderId = orderId,
                Status = StatusCancelled,
                StatusDetail = "cancelled_by_user",
                CurrencyId = CurrencyBrl,
                PaymentMethodId = PixPaymentMethodId,
                PaymentTypeId = PixPaymentTypeId,
                IsSimulated = true,
                RawPayload = JsonSerializer.Serialize(new { id = orderId, status = StatusCancelled, mode = "fake" })
            };
        }

        using var httpRequest = BuildRequest(
            HttpMethod.Post,
            $"/v1/orders/{Uri.EscapeDataString(orderId)}/cancel",
            accessToken,
            idempotencyKey: $"cancel-{Guid.NewGuid():N}",
            content: null);

        using var response = await _httpClient.SendAsync(httpRequest, cancellationToken);
        var rawPayload = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            if (response.StatusCode != HttpStatusCode.Conflict)
            {
                throw new HttpRequestException(
                    $"Mercado Pago order cancellation failed: {response.StatusCode} - {rawPayload}",
                    inner: null,
                    response.StatusCode);
            }

            var code = ReadFirstErrorCode(rawPayload);
            if (code is not (OrderAlreadyCanceledCode or CannotCancelOrderCode))
            {
                throw new MercadoPagoOrderConflictException(code ?? OrderConflictCode, rawPayload);
            }
        }

        return await GetOrderDetailsAsync(orderId, useSandbox, cancellationToken);
    }

    /// <summary>
    /// Traduz o status da Orders API para o vocabulário usado pela assinatura. A transação
    /// (<c>transactions.payments[0].status</c>) fala primeiro; o status da order serve de
    /// fallback. Status desconhecido é devolvido em minúsculas para aparecer na auditoria sem ser
    /// confundido com um estado conhecido.
    /// </summary>
    private static string NormalizeOrderStatus(
        string? paymentStatus,
        string? orderStatus,
        string? statusDetail)
    {
        var raw = FirstNonEmpty(paymentStatus, orderStatus, statusDetail);
        if (raw is null)
        {
            return StatusPending;
        }

        var value = raw.Trim().ToLowerInvariant();
        var prefix = value.Split('/', 2)[0];

        return prefix switch
        {
            "approved" or "accredited" or "processed" => StatusApproved,
            // `in_review` (status da order) e `pending_review_manual` (status_detail da transação)
            // são estados documentados de análise antifraude: o pagamento ainda pode ser aprovado,
            // então a cobrança continua aguardando em vez de virar status desconhecido.
            "pending" or "processing" or "in_process" or "created" or "authorized"
                or "action_required" or "waiting_transfer" or "waiting_payment"
                or "waiting_capture" or "pending_challenge" or "waiting_retry"
                or "in_review" or "pending_review_manual" => StatusPending,
            "rejected" or "failed" => StatusRejected,
            "cancelled" or "canceled" or "expired" => StatusCancelled,
            "refunded" => StatusRefunded,
            "charged_back" => StatusChargedBack,
            // `partially_refunded` chega como detalhe de uma order `processed`: o pagamento foi
            // concluído e só parte do valor voltou, então não é um estorno do ciclo. Como valor
            // primário ele fica sem mapeamento de propósito e o reconciler não altera a cobrança.
            _ => value
        };
    }

    /// <summary>
    /// A Orders API distingue <c>amount</c> (valor cobrado) de <c>paid_amount</c> (valor realmente
    /// pago, já com descontos). Para pagamento aprovado é o valor pago que precisa casar com a
    /// cobrança; fora disso o <c>paid_amount</c> costuma vir <c>"0.00"</c> (PIX pendente), então o
    /// valor cobrado é o que descreve a tentativa.
    /// </summary>
    private static decimal? ResolveOrderAmount(
        MercadoPagoOrderTransaction? payment,
        string normalizedStatus,
        JsonElement? totalAmount)
    {
        return normalizedStatus == StatusApproved
            ? ParseAmount(payment?.PaidAmount) ?? ParseAmount(payment?.Amount) ?? ParseAmount(totalAmount)
            : ParseAmount(payment?.Amount) ?? ParseAmount(payment?.PaidAmount) ?? ParseAmount(totalAmount);
    }

    /// <summary>
    /// A resposta da Orders API não traz <c>currency_id</c> — só <c>country_code</c>. O reconciler
    /// recusa pagamento sem moeda, então a moeda é derivada do país da order: a aplicação do
    /// Mercado Pago do urbeat é brasileira e transaciona só BRL. Um país diferente de <c>BRA</c>
    /// não vira BRL por presunção: a moeda fica nula e a cobrança não é aceita como paga.
    /// </summary>
    private static string? ResolveOrderCurrency(
        MercadoPagoOrderTransaction? payment,
        MercadoPagoOrderResponse payload)
    {
        var explicitCurrency = FirstNonEmpty(payment?.CurrencyId, payload.CurrencyId);
        if (explicitCurrency is not null)
        {
            return explicitCurrency;
        }

        if (string.IsNullOrWhiteSpace(payload.CountryCode)
            || string.Equals(payload.CountryCode, "BRA", StringComparison.OrdinalIgnoreCase))
        {
            return CurrencyBrl;
        }

        return null;
    }

    private static string? ResolvePaymentTypeId(string? paymentMethodId, string? paymentTypeId, string? fallbackTypeId)
    {
        if (!string.IsNullOrWhiteSpace(paymentTypeId))
        {
            return paymentTypeId;
        }

        if (!string.IsNullOrWhiteSpace(fallbackTypeId))
        {
            return fallbackTypeId;
        }

        return string.Equals(paymentMethodId, PixPaymentMethodId, StringComparison.OrdinalIgnoreCase)
            ? PixPaymentTypeId
            : null;
    }

    private static DateTime? ResolveExpirationUtc(
        DateTimeOffset? dateOfExpiration,
        string? paymentMethodId,
        int pixFallbackMinutes)
    {
        if (dateOfExpiration is not null)
        {
            return dateOfExpiration.Value.UtcDateTime;
        }

        // Sem `date_of_expiration` do gateway, o PIX ainda precisa vencer: sem uma expiração
        // registrada a cobrança `Pending` nunca liberaria nova tentativa (`IsPayable`). O fallback
        // usa a mesma duração enviada em `expiration_time`, para banco e gateway concordarem.
        return string.Equals(paymentMethodId, PixPaymentMethodId, StringComparison.OrdinalIgnoreCase)
            ? DateTime.UtcNow.AddMinutes(pixFallbackMinutes)
            : null;
    }

    private static string? FirstNonEmpty(params string?[] values)
        => values.FirstOrDefault(value => !string.IsNullOrWhiteSpace(value));

    /// <summary>
    /// Lê <c>errors[0].code</c> do corpo de erro do gateway, tolerando corpo vazio ou que não seja
    /// JSON (nesse caso devolve <c>null</c> e a falha segue como <c>HttpRequestException</c>).
    /// </summary>
    private static string? ReadFirstErrorCode(string rawPayload)
    {
        if (string.IsNullOrWhiteSpace(rawPayload))
        {
            return null;
        }

        try
        {
            using var document = JsonDocument.Parse(rawPayload);
            if (document.RootElement.ValueKind != JsonValueKind.Object
                || !document.RootElement.TryGetProperty("errors", out var errors)
                || errors.ValueKind != JsonValueKind.Array
                || errors.GetArrayLength() == 0)
            {
                return null;
            }

            var first = errors[0];
            if (first.ValueKind != JsonValueKind.Object
                || !first.TryGetProperty("code", out var code)
                || code.ValueKind != JsonValueKind.String)
            {
                return null;
            }

            var value = code.GetString();
            return string.IsNullOrWhiteSpace(value) ? null : value;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string FormatAmount(decimal amount)
        => amount.ToString("0.00", CultureInfo.InvariantCulture);

    /// <summary>A Orders API devolve valores como string (por exemplo <c>"29.90"</c>).</summary>
    private static decimal? ParseAmount(JsonElement? element)
    {
        if (element is not { } value)
        {
            return null;
        }

        return value.ValueKind switch
        {
            JsonValueKind.Number when value.TryGetDecimal(out var number) => number,
            JsonValueKind.String when decimal.TryParse(
                value.GetString(),
                NumberStyles.Number,
                CultureInfo.InvariantCulture,
                out var parsed) => parsed,
            _ => null
        };
    }

    private MercadoPagoOrderPaymentResult BuildSimulatedOrderPayment(
        MercadoPagoOrderPaymentRequest request,
        PixExpirationPolicy.Resolution pixExpiration)
    {
        var isPix = request.IsPix;

        // Prefixo ORD: a entrega do webhook roteia ids não numéricos para a leitura de orders.
        var fakeOrderId = $"ORDSIM{DateTime.UtcNow:yyyyMMddHHmmss}{Random.Shared.Next(1000, 10_000)}";
        var status = isPix ? StatusPending : StatusApproved;
        var statusDetail = isPix ? "pending_waiting_transfer" : "accredited";

        var fakePayload = JsonSerializer.Serialize(new
        {
            id = fakeOrderId,
            status,
            status_detail = statusDetail,
            total_amount = FormatAmount(request.Amount),
            currency_id = CurrencyBrl,
            external_reference = request.ExternalReference,
            mode = "fake"
        });

        return new MercadoPagoOrderPaymentResult
        {
            OrderId = fakeOrderId,
            Status = status,
            StatusDetail = statusDetail,
            PaymentMethodId = request.PaymentMethodId,
            PaymentTypeId = request.PaymentTypeId
                             ?? (request.IsPix ? PixPaymentTypeId : null),
            Amount = request.Amount,
            CurrencyId = CurrencyBrl,
            QrCode = isPix ? $"00020126SIMULADO{request.ExternalReference}" : null,
            QrCodeBase64 = isPix ? SimulatedQrCodeBase64 : null,
            ExpiresAtUtc = isPix ? DateTime.UtcNow.AddMinutes(pixExpiration.FallbackMinutes) : null,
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

    private sealed class MercadoPagoOrderResponse
    {
        [JsonPropertyName("id")]
        public string? Id { get; init; }

        [JsonPropertyName("status")]
        public string? Status { get; init; }

        [JsonPropertyName("status_detail")]
        public string? StatusDetail { get; init; }

        [JsonPropertyName("external_reference")]
        public string? ExternalReference { get; init; }

        [JsonPropertyName("total_amount")]
        public JsonElement? TotalAmount { get; init; }

        [JsonPropertyName("currency_id")]
        public string? CurrencyId { get; init; }

        /// <summary>
        /// A resposta da Orders API identifica o país da order (<c>BRA</c>) em vez de devolver
        /// <c>currency_id</c>; é daqui que a moeda BRL é derivada.
        /// </summary>
        [JsonPropertyName("country_code")]
        public string? CountryCode { get; init; }

        [JsonPropertyName("transactions")]
        public MercadoPagoOrderTransactions? Transactions { get; init; }
    }

    private sealed class MercadoPagoOrderTransactions
    {
        [JsonPropertyName("payments")]
        public List<MercadoPagoOrderTransaction>? Payments { get; init; }
    }

    private sealed class MercadoPagoOrderTransaction
    {
        [JsonPropertyName("id")]
        public string? Id { get; init; }

        [JsonPropertyName("status")]
        public string? Status { get; init; }

        [JsonPropertyName("status_detail")]
        public string? StatusDetail { get; init; }

        [JsonPropertyName("amount")]
        public JsonElement? Amount { get; init; }

        [JsonPropertyName("paid_amount")]
        public JsonElement? PaidAmount { get; init; }

        [JsonPropertyName("currency_id")]
        public string? CurrencyId { get; init; }

        [JsonPropertyName("date_approved")]
        public DateTimeOffset? DateApproved { get; init; }

        [JsonPropertyName("date_of_expiration")]
        public DateTimeOffset? DateOfExpiration { get; init; }

        [JsonPropertyName("payment_method")]
        public MercadoPagoOrderPaymentMethod? PaymentMethod { get; init; }
    }

    private sealed class MercadoPagoOrderPaymentMethod
    {
        [JsonPropertyName("id")]
        public string? Id { get; init; }

        [JsonPropertyName("type")]
        public string? Type { get; init; }

        [JsonPropertyName("qr_code")]
        public string? QrCode { get; init; }

        [JsonPropertyName("qr_code_base64")]
        public string? QrCodeBase64 { get; init; }

        [JsonPropertyName("ticket_url")]
        public string? TicketUrl { get; init; }
    }
}
