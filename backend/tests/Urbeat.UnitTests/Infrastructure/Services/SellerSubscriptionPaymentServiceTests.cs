using FluentAssertions;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Subscriptions;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Persistence.UnitOfWork;
using Urbeat.Infrastructure.Services;
using Urbeat.Infrastructure.Services.Payments;
using Xunit;

namespace Urbeat.UnitTests.Infrastructure.Services;

/// <summary>
/// Criação do pagamento da mensalidade. O que importa aqui é o contrato com o gateway: o valor
/// cobrado é sempre o da cobrança persistida (nunca o que o navegador manda), o PIX leva o CPF
/// normalizado e o cartão leva só o token do Payment Brick — a expiração do PIX é resolvida no
/// adapter, que lê <c>Payment.MercadoPagoPixExpirationMinutes</c> (dashboard) a cada cobrança e usa
/// <c>MercadoPago:PixExpirationMinutes</c> apenas como fallback.
/// </summary>
public sealed class SellerSubscriptionPaymentServiceTests : IDisposable
{
    private readonly ApplicationDbContext _db;
    private readonly Mock<IMercadoPagoCheckoutAdapter> _adapter = new();
    private readonly Mock<ISubscriptionPaymentReconciler> _reconciler = new();
    private readonly SellerSubscriptionPaymentService _sut;
    private MercadoPagoOrderPaymentRequest? _capturedRequest;
    private bool? _capturedUseSandbox;

    public SellerSubscriptionPaymentServiceTests()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-subscription-payment-{Guid.NewGuid():N}")
            .Options;
        _db = new ApplicationDbContext(options);

        _reconciler
            .Setup(x => x.ApplyAsync(
                It.IsAny<Guid>(),
                It.IsAny<SubscriptionGatewayPayment>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        _sut = CreateService(new MercadoPagoOptions
        {
            PublicKey = "TEST-PUBLIC-KEY",
            AllowSimulation = false
        });
    }

    /// <summary>
    /// Reaproveita o EF InMemory e os mocks, variando só as opções do Mercado Pago — é o que
    /// permite testar o sandbox sem duplicar o arranjo.
    /// </summary>
    private SellerSubscriptionPaymentService CreateService(MercadoPagoOptions options) => new(
        _db,
        _adapter.Object,
        _reconciler.Object,
        Options.Create(options),
        new EfUnitOfWork(_db),
        Mock.Of<ILogger<SellerSubscriptionPaymentService>>());

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task PixPayment_ShouldSendThePersistedAmountAndTheNormalizedPayerCpf()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        SetupAdapter(PendingPixResult());

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.Pix,
            PayerCpf = "123.456.789-09"
        }, ipAddress: null);

        result.Response.Should().NotBeNull();
        result.ValidationError.Should().BeNull();

        var captured = _capturedRequest;
        captured.Should().NotBeNull();
        captured!.Amount.Should().Be(99.90m, "o valor cobrado é sempre o da cobrança persistida");
        captured.PaymentMethodId.Should().Be("pix");
        captured.PaymentTypeId.Should().Be("bank_transfer");
        captured.PayerCpf.Should().Be("12345678909");
        captured.PayerEmail.Should().Be("lojista@urbeat.local");
        captured.ExternalReference.Should().Be(chargeId.ToString());
        captured.Token.Should().BeNull("PIX não leva token de cartão");
        captured.Installments.Should().BeNull("parcelas são campo de cartão na Orders API");
        captured.IdempotencyKey.Should().Be(
            $"sub-charge:{chargeId}:0",
            "cobrança sem tentativa anterior usa a chave inicial determinística");
    }

    [Fact]
    public async Task PixPayment_ShouldExposeTheOrderIdAsThePaymentId()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        var pix = PendingPixResult();
        SetupAdapter(pix);

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.Pix,
            PayerCpf = "123.456.789-09"
        }, ipAddress: null);

        var response = result.Response!;
        response.PaymentId.Should().Be(pix.OrderId, "o id do pagamento na Orders API é o id da order");
        response.Status.Should().Be("pending");
        response.StatusDetail.Should().Be("pending_waiting_transfer");
    }

    [Fact]
    public async Task CardPayment_ShouldSendTheBrickTokenAndInstallmentsWithoutPayerCpf()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        SetupAdapter(new MercadoPagoOrderPaymentResult
        {
            OrderId = "ORD01JCARDPAY",
            Status = "approved",
            StatusDetail = "accredited",
            PaymentMethodId = "visa",
            PaymentTypeId = "credit_card",
            Amount = 99.90m,
            CurrencyId = "BRL"
        });

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.CreditCard,
            CardToken = "brick-card-token",
            PaymentMethodId = "visa",
            PaymentTypeId = "credit_card",
            Installments = 1
        }, ipAddress: null);

        result.Response.Should().NotBeNull();
        result.Response!.Status.Should().Be("approved");

        var captured = _capturedRequest;
        captured.Should().NotBeNull();
        captured!.Token.Should().Be("brick-card-token");
        captured.Installments.Should().Be(1);
        captured.PaymentMethodId.Should().Be("visa");
        captured.PaymentTypeId.Should().Be("credit_card");
        captured.PayerCpf.Should().BeNull("o CPF é exigido só no PIX");
    }

    [Fact]
    public async Task CardPayment_ShouldDefaultInstallmentsToOne_WhenTheBrickOmitsIt()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        SetupAdapter(ApprovedCardResult());

        await _sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.CreditCard,
            CardToken = "brick-card-token",
            PaymentMethodId = "visa",
            Installments = null
        }, ipAddress: null);

        _capturedRequest!.Installments.Should().Be(1);
        _capturedRequest.PaymentTypeId.Should().Be("credit_card");
    }

    /// <summary>
    /// Sandbox ligado: a cobrança precisa sair pelas credenciais de teste e com o comprador de
    /// teste. Mandar o e-mail real do lojista faria o Mercado Pago recusar com "One of the parties
    /// is a test user"; usar o token de produção seria pior ainda — dinheiro de verdade.
    /// </summary>
    [Fact]
    public async Task PixPayment_ShouldUseTheSandboxPayerAndCredentials_WhenSandboxIsEnabled()
    {
        var sut = CreateService(CompleteSandboxOptions());
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        SetupAdapter(PendingPixResult());

        var result = await sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);

        result.ValidationError.Should().BeNull();
        result.Response.Should().NotBeNull();

        var captured = _capturedRequest;
        captured.Should().NotBeNull();
        captured!.PayerEmail.Should().Be("comprador@testuser.com", "payer de teste é obrigatório no sandbox");
        captured.PayerFirstName.Should().Be("Comprador");
        captured.PayerLastName.Should().Be("Teste");
        captured.PayerCpf.Should().Be("12345678909");
        _capturedUseSandbox.Should().BeTrue("a credencial é escolhida por esta flag no adapter");
        result.Response!.IsSandbox.Should().BeTrue();

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.IsSandbox.Should().BeTrue(
            "o flag decide por qual credencial o webhook e a verificação releem o pagamento");
    }

    [Fact]
    public async Task CardPayment_ShouldRecordTheSandboxFlagEvenWhenTheGatewayTransportFails()
    {
        var sut = CreateService(CompleteSandboxOptions());
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<bool>(),
                It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("gateway fora do ar"));

        var result = await sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.CreditCard,
            CardToken = "brick-card-token",
            PaymentMethodId = "visa",
            Installments = 1
        }, ipAddress: null);

        result.GatewayUnavailable.Should().BeTrue();

        // O EF InMemory devolve a instância rastreada: sem limpar o change tracker o teste passaria
        // mesmo sem nenhum SaveChanges, escondendo justamente a falha que ele precisa cobrir. A
        // leitura abaixo só vê o que foi efetivamente persistido no store.
        _db.ChangeTracker.Clear();

        var charge = await _db.SellerSubscriptionCharges
            .AsNoTracking()
            .SingleAsync(c => c.Id == chargeId);
        charge.IsSandbox.Should().BeTrue(
            "a order de teste pode ter sido criada mesmo sem resposta: a releitura precisa usar o sandbox");
    }

    /// <summary>
    /// Fail-closed: sandbox ligado com configuração incompleta bloqueia a cobrança antes de qualquer
    /// chamada. Cair no token de produção por omissão cobraria dinheiro real de um teste.
    /// </summary>
    [Theory]
    [InlineData("", "SANDBOX-PUBLIC-KEY", "comprador@testuser.com")]
    [InlineData("SANDBOX-ACCESS-TOKEN", "", "comprador@testuser.com")]
    [InlineData("SANDBOX-ACCESS-TOKEN", "SANDBOX-PUBLIC-KEY", "")]
    public async Task CreatePayment_ShouldFailClosed_WhenTheSandboxConfigurationIsIncomplete(
        string sandboxAccessToken,
        string sandboxPublicKey,
        string sandboxPayerEmail)
    {
        var sut = CreateService(CompleteSandboxOptions(
            sandboxAccessToken: sandboxAccessToken,
            sandboxPublicKey: sandboxPublicKey,
            sandboxPayerEmail: sandboxPayerEmail));
        var (sellerId, chargeId) = await SeedPayableChargeAsync();

        var result = await sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);

        result.ValidationError.Should().Be("Pagamento indisponível: configuração de sandbox incompleta.");

        _adapter.Verify(
            x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<bool>(),
                It.IsAny<CancellationToken>()),
            Times.Never,
            "nenhuma chamada pode acontecer com credenciais incompletas");

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.IsSandbox.Should().BeFalse("a tentativa nem chegou ao gateway");
    }

    [Fact]
    public async Task GetPaymentBrickConfiguration_ShouldReturnTheSandboxPublicKeyAndPayer()
    {
        var sut = CreateService(CompleteSandboxOptions());
        var (sellerId, chargeId) = await SeedPayableChargeAsync();

        var config = await sut.GetPaymentBrickConfigurationAsync(sellerId, chargeId);

        config.Should().NotBeNull();
        config!.PublicKey.Should().Be("SANDBOX-PUBLIC-KEY");
        config.PayerEmail.Should().Be("comprador@testuser.com");
        config.PayerFirstName.Should().Be("Comprador");
        config.PayerLastName.Should().Be("Teste");
        config.IsSandbox.Should().BeTrue("a tela exibe o aviso de que nenhuma cobrança real será feita");
        config.ChargeId.Should().Be(chargeId);
        config.Amount.Should().Be(99.90m);
    }

    [Fact]
    public async Task GetPaymentBrickConfiguration_ShouldReturnNull_WhenTheSandboxConfigurationIsIncomplete()
    {
        var sut = CreateService(CompleteSandboxOptions(sandboxPublicKey: string.Empty));
        var (sellerId, chargeId) = await SeedPayableChargeAsync();

        var config = await sut.GetPaymentBrickConfigurationAsync(sellerId, chargeId);

        config.Should().BeNull("brick sem configuração completa vira 404, nunca a chave de produção");
    }

    [Fact]
    public async Task Verify_ShouldReadTheOrderWithTheSandboxFlagPersistedOnTheCharge()
    {
        var sut = CreateService(CompleteSandboxOptions());
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTSANDBOX01",
            isSandbox: true);

        _adapter
            .Setup(x => x.GetOrderDetailsAsync("ORDTSTSANDBOX01", true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoOrderDetails
            {
                OrderId = "ORDTSTSANDBOX01",
                Status = "pending",
                StatusDetail = "pending_waiting_transfer",
                Amount = 99.90m,
                CurrencyId = "BRL",
                PaymentMethodId = "pix",
                PaymentTypeId = "bank_transfer"
            });

        var result = await sut.VerifyChargeAsync(sellerId, chargeId, ipAddress: null);

        result.GatewayUnavailable.Should().BeFalse();
        _adapter.Verify(
            x => x.GetOrderDetailsAsync("ORDTSTSANDBOX01", true, It.IsAny<CancellationToken>()),
            Times.Once,
            "a order de teste só existe no ambiente de teste; o id dá 404 em produção");
    }

    private static MercadoPagoOptions CompleteSandboxOptions(
        string sandboxAccessToken = "SANDBOX-ACCESS-TOKEN",
        string sandboxPublicKey = "SANDBOX-PUBLIC-KEY",
        string sandboxPayerEmail = "comprador@testuser.com") => new()
    {
        AccessToken = "PROD-ACCESS-TOKEN",
        PublicKey = "PROD-PUBLIC-KEY",
        AllowSimulation = false,
        SandboxEnabled = true,
        SandboxAccessToken = sandboxAccessToken,
        SandboxPublicKey = sandboxPublicKey,
        SandboxPayerEmail = sandboxPayerEmail,
        SandboxPayerFirstName = "Comprador",
        SandboxPayerLastName = "Teste",
        SandboxPayerCpf = "12345678909"
    };

    [Fact]
    public async Task CreatePayment_ShouldReturnGatewayError_WhenMercadoPagoRejectsTheRequest()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<bool>(),
                It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                "Mercado Pago order creation failed: BadRequest - invalid payment method",
                inner: null,
                System.Net.HttpStatusCode.BadRequest));

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, new CreateSubscriptionChargePaymentRequestDto
        {
            PaymentMethod = SubscriptionPaymentMethod.Pix,
            PayerCpf = "123.456.789-09"
        }, ipAddress: null);

        result.Response.Should().BeNull();
        result.GatewayError.Should().NotBeNullOrWhiteSpace();
        result.GatewayUnavailable.Should().BeFalse("400 é recusa do gateway, não indisponibilidade");

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway,
            "uma recusa não pode consumir a cobrança: o lojista precisa poder tentar de novo");
        charge.LastPaymentAttemptAtUtc.Should().NotBeNull(
            "a recusa explícita gira a chave para que a próxima tentativa não reenvie a mesma");
    }

    /// <summary>
    /// O Mercado Pago guarda a order inconsistente sob a chave e instrui trocar de chave. A
    /// primeira tentativa precisa repetir com uma chave nova, sem deixar o lojista preso.
    /// </summary>
    [Fact]
    public async Task CreatePayment_ShouldRetryWithANewKey_WhenTheOrderStaysInconsistent()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        var keys = new List<string>();
        var pix = PendingPixResult();

        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<bool>(),
                It.IsAny<CancellationToken>()))
            .Returns<MercadoPagoOrderPaymentRequest, bool, CancellationToken>((request, _, _) =>
            {
                keys.Add(request.IdempotencyKey);
                return keys.Count == 1
                    ? throw new MercadoPagoOrderConflictException("order_inconsistent_state", "{}")
                    : Task.FromResult(pix);
            });

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);

        result.Response.Should().NotBeNull("a repetição com chave nova destrava o pagamento");
        result.Response!.PaymentId.Should().Be(pix.OrderId);
        keys.Should().HaveCount(2);
        keys[0].Should().Be($"sub-charge:{chargeId}:0");
        keys[1].Should().NotBe(keys[0], "o gateway exige uma chave de idempotência diferente");
        keys[1].Should().StartWith($"sub-charge:{chargeId}:");

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.LastPaymentAttemptAtUtc.Should().NotBeNull("a chave que criou a order fica registrada");
        keys[1].Should().Be(
            $"sub-charge:{chargeId}:{charge.LastPaymentAttemptAtUtc!.Value.Ticks}",
            "a marca persistida é exatamente a tentativa que criou a order");
    }

    [Fact]
    public async Task CreatePayment_ShouldReturnGatewayUnavailable_AndAdvanceTheKey_WhenTheRetryAlsoFails()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        var keys = new List<string>();

        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<bool>(),
                It.IsAny<CancellationToken>()))
            .Callback<MercadoPagoOrderPaymentRequest, bool, CancellationToken>(
                (request, _, _) => keys.Add(request.IdempotencyKey))
            .ThrowsAsync(new MercadoPagoOrderConflictException("order_inconsistent_state", "{}"));

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);

        result.Response.Should().BeNull();
        result.GatewayUnavailable.Should().BeTrue("o 409 é estado interno do gateway, não erro do lojista");
        result.GatewayError.Should().NotBeNullOrWhiteSpace();

        keys.Should().HaveCount(2);
        keys[1].Should().NotBe(keys[0]);

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
        charge.LastPaymentAttemptAtUtc.Should().NotBeNull(
            "o próximo POST precisa usar outra chave em vez de repetir a order travada");
        charge.LastPaymentAttemptAtUtc!.Value.Ticks.Should().BeGreaterThan(
            long.Parse(keys[1].Split(':')[^1]),
            "a marca persistida fica posterior à chave também recusada, nunca igual a ela");
    }

    [Fact]
    public async Task CreatePayment_ShouldReuseTheKey_WhenTheFailureIsATransportFailure()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        var keys = new List<string>();

        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<bool>(),
                It.IsAny<CancellationToken>()))
            .Callback<MercadoPagoOrderPaymentRequest, bool, CancellationToken>(
                (request, _, _) => keys.Add(request.IdempotencyKey))
            .ThrowsAsync(new HttpRequestException(
                "gateway timeout",
                inner: null,
                System.Net.HttpStatusCode.ServiceUnavailable));

        var first = await _sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);
        var second = await _sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);

        first.GatewayUnavailable.Should().BeTrue();
        second.GatewayUnavailable.Should().BeTrue();
        keys.Should().HaveCount(2);
        keys[1].Should().Be(keys[0],
            "falha de transporte não prova que nada foi criado: a chave precisa permanecer para deduplicar");

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.LastPaymentAttemptAtUtc.Should().BeNull("falha de transporte não avança a marca");
    }

    [Fact]
    public async Task CreatePayment_ShouldRotateTheKeyBetweenExplicitRefusals()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        var keys = new List<string>();

        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<bool>(),
                It.IsAny<CancellationToken>()))
            .Callback<MercadoPagoOrderPaymentRequest, bool, CancellationToken>(
                (request, _, _) => keys.Add(request.IdempotencyKey))
            .ThrowsAsync(new HttpRequestException(
                "invalid payment method",
                inner: null,
                System.Net.HttpStatusCode.BadRequest));

        var first = await _sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);
        var second = await _sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);

        first.GatewayUnavailable.Should().BeFalse("400 é recusa do gateway, não indisponibilidade");
        second.GatewayUnavailable.Should().BeFalse();
        keys.Should().HaveCount(2);
        keys[1].Should().NotBe(keys[0],
            "cada recusa explícita gira a marca para que a próxima tentativa não reenvie a chave recusada");
    }

    [Fact]
    public async Task CreatePayment_ShouldNotRepeatTheRetryKey_WhenTheRetryIsExplicitlyRefused()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        var keys = new List<string>();

        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<bool>(),
                It.IsAny<CancellationToken>()))
            .Returns<MercadoPagoOrderPaymentRequest, bool, CancellationToken>((request, _, _) =>
            {
                keys.Add(request.IdempotencyKey);
                return keys.Count == 1
                    ? throw new MercadoPagoOrderConflictException("order_inconsistent_state", "{}")
                    : throw new HttpRequestException(
                        "invalid payer",
                        inner: null,
                        System.Net.HttpStatusCode.BadRequest);
            });

        var first = await _sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);
        first.GatewayUnavailable.Should().BeFalse("a recusa do retry é 400, não indisponibilidade");

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        var nextKey = $"sub-charge:{chargeId}:{charge!.LastPaymentAttemptAtUtc!.Value.Ticks}";
        nextKey.Should().NotBe(keys[1], "a chave recusada no retry não pode ser reenviada no próximo POST");

        await _sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);
        keys.Should().HaveCount(3);
        keys[2].Should().Be(nextKey);
    }

    [Fact]
    public async Task CreatePayment_ShouldReturnGatewayUnavailable_WhenTheRetryResponseIsUnreadable()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        var calls = 0;

        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<bool>(),
                It.IsAny<CancellationToken>()))
            .Returns<MercadoPagoOrderPaymentRequest, bool, CancellationToken>((_, _, _) =>
            {
                calls++;
                throw calls == 1
                    ? new MercadoPagoOrderConflictException("order_inconsistent_state", "{}")
                    : new InvalidOperationException("Mercado Pago order response could not be parsed.");
            });

        var result = await _sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);

        result.Response.Should().BeNull();
        result.GatewayUnavailable.Should().BeTrue(
            "resposta ilegível no retry vira indisponibilidade transitória, nunca 500");
        calls.Should().Be(2, "a chave foi girada e a tentativa repetida uma única vez");
    }

    [Fact]
    public async Task CreatePayment_ShouldUseOneKeyPerSuccessfulAttempt()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();
        SetupAdapter(PendingPixResult());

        await _sut.CreatePaymentAsync(sellerId, chargeId, PixRequest(), ipAddress: null);

        _adapter.Verify(
            x => x.CreateOrderPaymentAsync(It.IsAny<MercadoPagoOrderPaymentRequest>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()),
            Times.Once);
        _capturedRequest!.IdempotencyKey.Should().Be($"sub-charge:{chargeId}:0");
    }

    /// <summary>
    /// "Já paguei, verificar agora": sem job de reconciliação, é a consulta ativa ao gateway que
    /// confirma o pagamento quando o webhook não chega. A ordem aprovada precisa virar cobrança paga.
    /// </summary>
    [Fact]
    public async Task Verify_ShouldApplyTheApprovedOrder_AndReportThePaymentAsConfirmed()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTVERIFY01");

        _adapter
            .Setup(x => x.GetOrderDetailsAsync("ORDTSTVERIFY01", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoOrderDetails
            {
                OrderId = "ORDTSTVERIFY01",
                Status = "approved",
                StatusDetail = "accredited",
                Amount = 99.90m,
                CurrencyId = "BRL",
                ExternalReference = chargeId.ToString(),
                PaymentMethodId = "pix",
                PaymentTypeId = "bank_transfer",
                DateApprovedUtc = DateTime.UtcNow
            });
        ApplyGatewayStatusToTheCharge();

        var result = await _sut.VerifyChargeAsync(sellerId, chargeId, ipAddress: null);

        result.NotFound.Should().BeFalse();
        result.GatewayUnavailable.Should().BeFalse();

        var response = result.Response!;
        response.GatewayChecked.Should().BeTrue();
        response.PaymentConfirmed.Should().BeTrue("a ordem aprovada foi aplicada pelo reconciler");
        response.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        response.Notice.Should().Contain("confirmado");

        _reconciler.Verify(
            x => x.ApplyAsync(
                chargeId,
                It.Is<SubscriptionGatewayPayment>(payment => payment.PaymentId == "ORDTSTVERIFY01" && payment.IsPaid),
                null,
                It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task Verify_ShouldReportThatTheGatewayIsStillProcessing()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTVERIFY02");

        _adapter
            .Setup(x => x.GetOrderDetailsAsync("ORDTSTVERIFY02", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoOrderDetails
            {
                OrderId = "ORDTSTVERIFY02",
                Status = "pending",
                StatusDetail = "pending_waiting_transfer",
                Amount = 99.90m,
                CurrencyId = "BRL",
                PaymentMethodId = "pix",
                PaymentTypeId = "bank_transfer"
            });

        var result = await _sut.VerifyChargeAsync(sellerId, chargeId, ipAddress: null);

        var response = result.Response!;
        response.GatewayChecked.Should().BeTrue();
        response.PaymentConfirmed.Should().BeFalse();
        response.Unverifiable.Should().BeFalse();
        response.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        response.Notice.Should().Contain("processando", "pendente é desfecho normal, não erro");
    }

    [Fact]
    public async Task Verify_ShouldNotQueryTheGateway_WhenTheChargeIsAlreadyPaid()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Paid,
            gatewayPaymentId: "ORDTSTVERIFY03");

        var result = await _sut.VerifyChargeAsync(sellerId, chargeId, ipAddress: null);

        var response = result.Response!;
        response.GatewayChecked.Should().BeFalse();
        response.PaymentConfirmed.Should().BeTrue();
        _adapter.Verify(
            x => x.GetOrderDetailsAsync(It.IsAny<string>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()),
            Times.Never,
            "cobrança concluída não tem o que consultar");
    }

    [Fact]
    public async Task Verify_ShouldExplainThatNoPaymentWasCreated_WhenTheChargeHasNoGatewayId()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync();

        var result = await _sut.VerifyChargeAsync(sellerId, chargeId, ipAddress: null);

        var response = result.Response!;
        response.GatewayChecked.Should().BeFalse();
        response.PaymentConfirmed.Should().BeFalse();
        response.Notice.Should().Contain("não existe um pagamento");
        _adapter.Verify(
            x => x.GetOrderDetailsAsync(It.IsAny<string>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    /// <summary>
    /// Id numérico é da API legada de payments, que a aplicação da Orders API recusa com 401/403.
    /// Repetir não muda nada: a verificação responde 200 informando que não conseguiu consultar,
    /// em vez de prometer que o pagamento não existe.
    /// </summary>
    [Fact]
    public async Task Verify_ShouldTreatLegacyCredentialRefusalAsUnverifiable()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "1234567890");

        _adapter
            .Setup(x => x.GetPaymentDetailsAsync("1234567890", null, It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                "Mercado Pago payment details failed: Unauthorized",
                inner: null,
                System.Net.HttpStatusCode.Unauthorized));

        var result = await _sut.VerifyChargeAsync(sellerId, chargeId, ipAddress: null);

        result.GatewayUnavailable.Should().BeFalse("a recusa é terminal, não transitória");

        var response = result.Response!;
        response.GatewayChecked.Should().BeFalse();
        response.Unverifiable.Should().BeTrue();
        response.PaymentConfirmed.Should().BeFalse();
        response.Notice.Should().Contain("automaticamente");

        _adapter.Verify(
            x => x.GetOrderDetailsAsync(It.IsAny<string>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()),
            Times.Never,
            "id numérico só existe no endpoint legado");
    }

    /// <summary>
    /// Id numérico vem da API legada de payments, que só existe em produção: uma cobrança de
    /// sandbox nasce na Orders API com id alfanumérico. Mesmo que a cobrança carregue o flag de
    /// sandbox (uma tentativa posterior falhou por transporte), o id legado precisa ser relido com
    /// a credencial de produção — a de teste devolveria 404 e a verificação diria "ainda não
    /// reconhece" um pagamento que existe.
    /// </summary>
    [Fact]
    public async Task Verify_ShouldReadALegacyPaymentIdWithTheProductionCredentials_EvenOnASandboxCharge()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "1234567890",
            isSandbox: true);

        _adapter
            .Setup(x => x.GetPaymentDetailsAsync("1234567890", null, false, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                "Mercado Pago payment details failed: NotFound",
                inner: null,
                System.Net.HttpStatusCode.NotFound));

        // O ambiente de teste não conhece o id: é exatamente a resposta que ele daria.
        _adapter
            .Setup(x => x.GetPaymentDetailsAsync("1234567890", null, true, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                "Mercado Pago payment details failed: NotFound",
                inner: null,
                System.Net.HttpStatusCode.NotFound));

        var result = await _sut.VerifyChargeAsync(sellerId, chargeId, ipAddress: null);

        result.Response!.Unverifiable.Should().BeTrue();

        _adapter.Verify(
            x => x.GetPaymentDetailsAsync("1234567890", null, false, It.IsAny<CancellationToken>()),
            Times.Once);
        _adapter.Verify(
            x => x.GetPaymentDetailsAsync("1234567890", null, true, It.IsAny<CancellationToken>()),
            Times.Never,
            "id legado é sempre de produção: o sandbox usa a Orders API");
    }

    [Fact]
    public async Task Verify_ShouldTreatAnOrderUnknownToTheGatewayAsUnverifiable()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTUNKNOWN");

        _adapter
            .Setup(x => x.GetOrderDetailsAsync("ORDTSTUNKNOWN", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                "Mercado Pago order lookup failed: NotFound",
                inner: null,
                System.Net.HttpStatusCode.NotFound));

        var result = await _sut.VerifyChargeAsync(sellerId, chargeId, ipAddress: null);

        result.GatewayUnavailable.Should().BeFalse();

        var response = result.Response!;
        response.GatewayChecked.Should().BeFalse();
        response.Unverifiable.Should().BeTrue();
        response.Notice.Should().Contain("ainda não reconhece");
    }

    [Fact]
    public async Task Verify_ShouldReturnGatewayUnavailable_WhenTheLookupFailsTransiently()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTFLAKY");

        _adapter
            .Setup(x => x.GetOrderDetailsAsync("ORDTSTFLAKY", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                "Mercado Pago order lookup failed: ServiceUnavailable",
                inner: null,
                System.Net.HttpStatusCode.ServiceUnavailable));

        var result = await _sut.VerifyChargeAsync(sellerId, chargeId, ipAddress: null);

        result.GatewayUnavailable.Should().BeTrue();
        result.Response.Should().BeNull();
        result.GatewayError.Should().NotBeNullOrWhiteSpace();
        _reconciler.Verify(
            x => x.ApplyAsync(
                It.IsAny<Guid>(),
                It.IsAny<SubscriptionGatewayPayment>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()),
            Times.Never,
            "falha de transporte não pode inventar estado");
    }

    [Fact]
    public async Task Verify_ShouldReturnNotFound_ForAnotherSeller()
    {
        var (_, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTVERIFY04");

        var result = await _sut.VerifyChargeAsync(Guid.CreateVersion7(), chargeId, ipAddress: null);

        result.NotFound.Should().BeTrue("cobrança de outra loja não pode revelar nada");
        _adapter.Verify(
            x => x.GetOrderDetailsAsync(It.IsAny<string>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    /// <summary>
    /// "Cancelar PIX e pagar com cartão": o lojista não deve esperar a expiração de um PIX que não
    /// vai pagar. O cancelamento passa o estado posterior ao reconciler e só libera o cartão quando
    /// a cobrança volta a aceitar pagamento.
    /// </summary>
    [Fact]
    public async Task Cancel_ShouldCancelTheOpenPixAndReleaseTheCharge()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTCANCEL01",
            gatewayPaymentMethodId: "pix",
            gatewayPaymentTypeId: "bank_transfer",
            paymentExpiresAtUtc: DateTime.UtcNow.AddMinutes(30));

        _adapter
            .Setup(x => x.CancelOrderAsync("ORDTSTCANCEL01", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(CancelledOrder("ORDTSTCANCEL01"));
        ApplyGatewayCancellationToTheCharge();

        var result = await _sut.CancelPixAsync(sellerId, chargeId, ipAddress: null);

        result.NotFound.Should().BeFalse();
        result.Conflict.Should().BeFalse();

        var response = result.Response!;
        response.GatewayChecked.Should().BeTrue();
        response.Cancelled.Should().BeTrue();
        response.PaymentConfirmed.Should().BeFalse();
        response.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.AwaitingGateway);
        response.Charge.IsPayable.Should().BeTrue("liberar o cartão é o objetivo do cancelamento");
        response.Charge.PaymentExpiresAtUtc.Should().BeNull("não sobrou PIX em aberto para expirar");
        response.Notice.Should().Contain("cartão");

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.LastPaymentAttemptAtUtc.Should().NotBeNull(
            "a chave do PIX cancelado não pode ser reenviada na próxima tentativa com cartão");
    }

    [Fact]
    public async Task Cancel_ShouldRevealThePayment_WhenThePixWasAlreadyPaid()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTCANCEL02",
            gatewayPaymentMethodId: "pix",
            gatewayPaymentTypeId: "bank_transfer",
            paymentExpiresAtUtc: DateTime.UtcNow.AddMinutes(30));

        _adapter
            .Setup(x => x.CancelOrderAsync("ORDTSTCANCEL02", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoOrderDetails
            {
                OrderId = "ORDTSTCANCEL02",
                Status = "approved",
                StatusDetail = "accredited",
                Amount = 99.90m,
                CurrencyId = "BRL",
                PaymentMethodId = "pix",
                PaymentTypeId = "bank_transfer",
                DateApprovedUtc = DateTime.UtcNow
            });
        ApplyGatewayCancellationToTheCharge();

        var result = await _sut.CancelPixAsync(sellerId, chargeId, ipAddress: null);

        var response = result.Response!;
        response.PaymentConfirmed.Should().BeTrue("dinheiro recebido nunca é descartado");
        response.Cancelled.Should().BeFalse();
        response.Charge.Status.Should().Be(SellerSubscriptionChargeStatus.Paid);
        response.Notice.Should().Contain("pago");

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.LastPaymentAttemptAtUtc.Should().BeNull("pago não reabre tentativa de pagamento");
    }

    [Theory]
    [InlineData(SellerSubscriptionChargeStatus.Paid)]
    [InlineData(SellerSubscriptionChargeStatus.Cancelled)]
    [InlineData(SellerSubscriptionChargeStatus.AwaitingGateway)]
    [InlineData(SellerSubscriptionChargeStatus.Failed)]
    public async Task Cancel_ShouldAnswerFromTheDatabase_WhenThereIsNoPixInFlight(
        SellerSubscriptionChargeStatus status)
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: status,
            gatewayPaymentId: null,
            gatewayPaymentMethodId: "pix",
            gatewayPaymentTypeId: "bank_transfer");

        var result = await _sut.CancelPixAsync(sellerId, chargeId, ipAddress: null);

        result.Conflict.Should().BeFalse("sem PIX em aberto a repetição é idempotente, não erro");
        result.NotFound.Should().BeFalse();

        var response = result.Response!;
        response.GatewayChecked.Should().BeFalse();
        response.Charge.Status.Should().Be(status);
        response.Notice.Should().NotBeNullOrWhiteSpace();

        _adapter.Verify(
            x => x.CancelOrderAsync(It.IsAny<string>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()),
            Times.Never,
            "não há order para cancelar");
    }

    [Fact]
    public async Task Cancel_ShouldReturnConflict_WhenThePendingPaymentHasNoGatewayId()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: null,
            gatewayPaymentMethodId: "pix",
            gatewayPaymentTypeId: "bank_transfer");

        var result = await _sut.CancelPixAsync(sellerId, chargeId, ipAddress: null);

        result.Conflict.Should().BeTrue();
        result.ConflictReason.Should().NotBeNullOrWhiteSpace();
        result.Response.Should().BeNull();
    }

    [Fact]
    public async Task Cancel_ShouldReturnConflict_ForACardPaymentUnderReview()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDA1CARDREVIEW",
            gatewayPaymentMethodId: "visa",
            gatewayPaymentTypeId: "credit_card");

        var result = await _sut.CancelPixAsync(sellerId, chargeId, ipAddress: null);

        result.Conflict.Should().BeTrue(
            "cancelar um cartão em análise esconderia um pagamento que ainda pode ser aprovado");
        _adapter.Verify(
            x => x.CancelOrderAsync(It.IsAny<string>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task Cancel_ShouldReturnConflict_ForAnIdFromTheLegacyPaymentsApi()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "1234567890",
            gatewayPaymentMethodId: "pix",
            gatewayPaymentTypeId: "bank_transfer");

        var result = await _sut.CancelPixAsync(sellerId, chargeId, ipAddress: null);

        result.Conflict.Should().BeTrue("id numérico só existe no endpoint legado, que é recusado");
        _adapter.Verify(
            x => x.CancelOrderAsync(It.IsAny<string>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task Cancel_ShouldReturnConflict_WhenTheGatewayRefusesToCancel()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTCANCEL03",
            gatewayPaymentMethodId: "pix",
            gatewayPaymentTypeId: "bank_transfer");

        _adapter
            .Setup(x => x.CancelOrderAsync("ORDTSTCANCEL03", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new MercadoPagoOrderConflictException("order_locked", "{}"));

        var result = await _sut.CancelPixAsync(sellerId, chargeId, ipAddress: null);

        result.Conflict.Should().BeTrue(
            "trocar para cartão com o PIX possivelmente vivo no gateway geraria duas cobranças");
        result.GatewayUnavailable.Should().BeFalse("conflito é recusa, não indisponibilidade");
        _reconciler.Verify(
            x => x.ApplyAsync(
                It.IsAny<Guid>(),
                It.IsAny<SubscriptionGatewayPayment>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()),
            Times.Never);

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
    }

    [Fact]
    public async Task Cancel_ShouldReturnGatewayUnavailable_WhenTheGatewayFailsTransiently()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTCANCEL04",
            gatewayPaymentMethodId: "pix",
            gatewayPaymentTypeId: "bank_transfer");

        _adapter
            .Setup(x => x.CancelOrderAsync("ORDTSTCANCEL04", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException(
                "Mercado Pago order cancellation failed: ServiceUnavailable",
                inner: null,
                System.Net.HttpStatusCode.ServiceUnavailable));

        var result = await _sut.CancelPixAsync(sellerId, chargeId, ipAddress: null);

        result.GatewayUnavailable.Should().BeTrue();
        result.Response.Should().BeNull();
        result.GatewayError.Should().NotBeNullOrWhiteSpace();

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.Status.Should().Be(SellerSubscriptionChargeStatus.Pending,
            "falha de transporte não prova nada: a cobrança continua como estava");
    }

    /// <summary>
    /// O <c>GET</c> seguinte ao cancelamento pode omitir a forma de pagamento. Sem o fallback da
    /// cobrança, o reconciler não reconheceria o cancelamento como PIX e a cobrança ficaria presa
    /// em <c>Pending</c> até a expiração — exatamente o que o botão existe para evitar.
    /// </summary>
    [Fact]
    public async Task Cancel_ShouldFallBackToTheChargePaymentMethod_WhenTheGatewayOmitsIt()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTCANCEL05",
            gatewayPaymentMethodId: "pix",
            gatewayPaymentTypeId: "bank_transfer");

        _adapter
            .Setup(x => x.CancelOrderAsync("ORDTSTCANCEL05", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MercadoPagoOrderDetails
            {
                OrderId = "ORDTSTCANCEL05",
                Status = "cancelled",
                StatusDetail = "cancelled_by_user"
            });
        ApplyGatewayCancellationToTheCharge();

        await _sut.CancelPixAsync(sellerId, chargeId, ipAddress: null);

        _reconciler.Verify(
            x => x.ApplyAsync(
                chargeId,
                It.Is<SubscriptionGatewayPayment>(payment =>
                    payment.PaymentMethodId == "pix" && payment.PaymentTypeId == "bank_transfer"),
                null,
                It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task Cancel_ShouldNotRotateTheKey_WhenTheChargeStaysPending()
    {
        var (sellerId, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTCANCEL06",
            gatewayPaymentMethodId: "pix",
            gatewayPaymentTypeId: "bank_transfer");

        _adapter
            .Setup(x => x.CancelOrderAsync("ORDTSTCANCEL06", It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(CancelledOrder("ORDTSTCANCEL06"));

        // O reconciler devolve `false` e não mexe na cobrança: o gateway ainda está processando.
        var result = await _sut.CancelPixAsync(sellerId, chargeId, ipAddress: null);

        result.Response!.Cancelled.Should().BeFalse("nada foi liberado ainda");
        result.Response.Notice.Should().Contain("processando");

        var charge = await _db.SellerSubscriptionCharges.FindAsync(chargeId);
        charge!.Status.Should().Be(SellerSubscriptionChargeStatus.Pending);
        charge.LastPaymentAttemptAtUtc.Should().BeNull(
            "enquanto o PIX existir, a chave que o criou não pode ser girada");
    }

    [Fact]
    public async Task Cancel_ShouldReturnNotFound_ForAnotherSeller()
    {
        var (_, chargeId) = await SeedPayableChargeAsync(
            status: SellerSubscriptionChargeStatus.Pending,
            gatewayPaymentId: "ORDTSTCANCEL07",
            gatewayPaymentMethodId: "pix",
            gatewayPaymentTypeId: "bank_transfer");

        var result = await _sut.CancelPixAsync(Guid.CreateVersion7(), chargeId, ipAddress: null);

        result.NotFound.Should().BeTrue("cobrança de outra loja não pode revelar nada");
        _adapter.Verify(
            x => x.CancelOrderAsync(It.IsAny<string>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    private static MercadoPagoOrderDetails CancelledOrder(string orderId) => new()
    {
        OrderId = orderId,
        Status = "cancelled",
        StatusDetail = "cancelled_by_user",
        Amount = 99.90m,
        CurrencyId = "BRL"
    };

    /// <summary>
    /// Espelha o reconciler real para o cancelamento: PIX cancelado volta a cobrança a
    /// <c>AwaitingGateway</c> com os dados do PIX limpos; aprovado vira pago.
    /// </summary>
    private void ApplyGatewayCancellationToTheCharge()
    {
        _reconciler
            .Setup(x => x.ApplyAsync(
                It.IsAny<Guid>(),
                It.IsAny<SubscriptionGatewayPayment>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(true)
            .Callback<Guid, SubscriptionGatewayPayment, string?, CancellationToken>((id, payment, _, _) =>
            {
                var charge = _db.SellerSubscriptionCharges.Find(id);
                if (charge is null)
                {
                    return;
                }

                if (payment.IsPaid)
                {
                    charge.Status = SellerSubscriptionChargeStatus.Paid;
                    charge.PaidAtUtc = payment.PaidAtUtc ?? DateTime.UtcNow;
                    return;
                }

                if (payment.IsFailed)
                {
                    charge.Status = SellerSubscriptionChargeStatus.AwaitingGateway;
                    charge.GatewayPaymentId = null;
                    charge.QrCode = null;
                    charge.QrCodeBase64 = null;
                    charge.TicketUrl = null;
                    charge.PaymentExpiresAtUtc = null;
                }
            });
    }

    /// <summary>
    /// Simula o reconciler aplicando o verdadeiro estado à cobrança: aprovar -> pago, pendente ->
    /// pendente. Sem isso a releitura após a verificação devolveria o estado do seed.
    /// </summary>
    private void ApplyGatewayStatusToTheCharge()
    {
        _reconciler
            .Setup(x => x.ApplyAsync(
                It.IsAny<Guid>(),
                It.IsAny<SubscriptionGatewayPayment>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(true)
            .Callback<Guid, SubscriptionGatewayPayment, string?, CancellationToken>((id, payment, _, _) =>
            {
                var charge = _db.SellerSubscriptionCharges.Find(id);
                if (charge is null)
                {
                    return;
                }

                if (payment.IsPaid)
                {
                    charge.Status = SellerSubscriptionChargeStatus.Paid;
                    charge.PaidAtUtc = payment.PaidAtUtc ?? DateTime.UtcNow;
                }
            });
    }

    private static CreateSubscriptionChargePaymentRequestDto PixRequest() => new()
    {
        PaymentMethod = SubscriptionPaymentMethod.Pix,
        PayerCpf = "123.456.789-09"
    };

    private void SetupAdapter(MercadoPagoOrderPaymentResult gatewayResult)
    {
        _adapter
            .Setup(x => x.CreateOrderPaymentAsync(
                It.IsAny<MercadoPagoOrderPaymentRequest>(),
                It.IsAny<bool>(),
                It.IsAny<CancellationToken>()))
            .Callback<MercadoPagoOrderPaymentRequest, bool, CancellationToken>(
                (request, useSandbox, _) =>
                {
                    _capturedRequest = request;
                    _capturedUseSandbox = useSandbox;
                })
            .ReturnsAsync(gatewayResult);
    }

    private static MercadoPagoOrderPaymentResult PendingPixResult() => new()
    {
        OrderId = "ORDTST01PIXPAY",
        Status = "pending",
        StatusDetail = "pending_waiting_transfer",
        PaymentMethodId = "pix",
        PaymentTypeId = "bank_transfer",
        Amount = 99.90m,
        CurrencyId = "BRL",
        QrCode = "000201-QR-CODE",
        QrCodeBase64 = "iVBORw0KGgo=",
        TicketUrl = "https://mercadopago.test/ticket",
        ExpiresAtUtc = DateTime.UtcNow.AddHours(24)
    };

    private static MercadoPagoOrderPaymentResult ApprovedCardResult() => new()
    {
        OrderId = "ORDTST01CARDPAY",
        Status = "approved",
        StatusDetail = "accredited",
        PaymentMethodId = "visa",
        PaymentTypeId = "credit_card",
        Amount = 99.90m,
        CurrencyId = "BRL"
    };

    private async Task<(Guid SellerId, Guid ChargeId)> SeedPayableChargeAsync(
        SellerSubscriptionChargeStatus status = SellerSubscriptionChargeStatus.AwaitingGateway,
        string? gatewayPaymentId = null,
        string? gatewayPaymentMethodId = null,
        string? gatewayPaymentTypeId = null,
        DateTime? paymentExpiresAtUtc = null,
        bool isSandbox = false)
    {
        var sellerId = Guid.CreateVersion7();
        _db.Users.Add(new IdentityUser<Guid>
        {
            Id = sellerId,
            UserName = "lojista@urbeat.local",
            Email = "lojista@urbeat.local",
            NormalizedUserName = "LOJISTA@URBEAT.LOCAL",
            NormalizedEmail = "LOJISTA@URBEAT.LOCAL",
            EmailConfirmed = true
        });

        var now = DateTime.UtcNow;
        var charge = new SellerSubscriptionCharge
        {
            SellerUserId = sellerId,
            StoreId = Guid.CreateVersion7(),
            PlanNameSnapshot = "Plano Pro",
            Amount = 99.90m,
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            Status = status,
            GatewayPaymentId = gatewayPaymentId,
            GatewayPaymentMethodId = gatewayPaymentMethodId,
            GatewayPaymentTypeId = gatewayPaymentTypeId,
            PaymentExpiresAtUtc = paymentExpiresAtUtc,
            IsSandbox = isSandbox,
            DueDateUtc = now.AddDays(3),
            BillingPeriodStartUtc = now,
            BillingPeriodEndUtc = now.AddMonths(1),
            IdempotencyKey = $"test-charge-{Guid.NewGuid():N}"
        };
        _db.SellerSubscriptionCharges.Add(charge);
        await _db.SaveChangesAsync();

        return (sellerId, charge.Id);
    }
}
