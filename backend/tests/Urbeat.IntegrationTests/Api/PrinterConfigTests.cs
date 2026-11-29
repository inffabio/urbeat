using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Urbeat.Application.Dtos;
using Urbeat.Application.DTOs;
using FluentAssertions;
using Urbeat.IntegrationTests.Infrastructure;

namespace Urbeat.IntegrationTests.Api;

/// <summary>
/// Covers the store printer configuration contract: the fields the seller dashboard owns (Wi-Fi
/// address and port, receipt content toggles, paper width, item layout) must round-trip, and a
/// payload written by an older client must keep today's receipt instead of turning content off.
/// </summary>
public sealed class PrinterConfigTests : IClassFixture<TestWebApplicationFactory>
{
    private readonly TestWebApplicationFactory _factory;

    public PrinterConfigTests(TestWebApplicationFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task SaveStoreConfig_ShouldApplyReceiptDefaults_WhenLegacyPayloadOmitsThem()
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var save = await client.PutAsJsonAsync("/api/printer-config/store", new
        {
            printerPresetId = Guid.NewGuid(),
            printerName = "POS-58",
            macAddress = (string?)null,
            copies = 1,
            autoPrint = false,
            autoCut = false,
            printKitchenCopy = true,
            printCounterCopy = true,
            printCustomerReceipt = false,
            printLogo = false,
            highlightOrderNumber = true,
            footerText = "Obrigado",
        });

        save.StatusCode.Should().Be(HttpStatusCode.OK, await save.Content.ReadAsStringAsync());

        var config = await GetConfigAsync(client);
        // Defaults must keep the exact receipt an existing store already prints.
        config.GetProperty("wifiPort").GetInt32().Should().Be(9100);
        config.GetProperty("paperWidth").GetString().Should().Be("58mm");
        config.GetProperty("itemPriceLayout").GetString().Should().Be("auto");
        config.GetProperty("printPhoneNumber").GetBoolean().Should().BeTrue();
        config.GetProperty("printAddress").GetBoolean().Should().BeTrue();
        config.GetProperty("printOrderNotes").GetBoolean().Should().BeTrue();
        config.GetProperty("printDeliveryDriver").GetBoolean().Should().BeTrue();
        config.GetProperty("printItemOptions").GetBoolean().Should().BeTrue();
        config.GetProperty("wifiIpAddress").ValueKind.Should().Be(JsonValueKind.Null);
        config.GetProperty("printerCatalogId").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task SaveStoreConfig_ShouldRoundTripEveryPrinterSetting()
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var save = await client.PutAsJsonAsync("/api/printer-config/store", new StorePrinterConfigRequestDto
        {
            PrinterPresetId = Guid.NewGuid(),
            PrinterName = "Escpos 80mm",
            WifiIpAddress = "192.168.0.50",
            WifiPort = 9101,
            Copies = 2,
            AutoCut = true,
            PrintPhoneNumber = false,
            PrintAddress = false,
            PrintOrderNotes = false,
            PrintDeliveryDriver = false,
            PrintItemOptions = false,
            ItemPriceLayout = "two-lines",
            PaperWidth = "80mm",
            PrinterCatalogId = "generic-pos-80-wifi",
        });

        save.StatusCode.Should().Be(HttpStatusCode.OK, await save.Content.ReadAsStringAsync());

        var config = await GetConfigAsync(client);
        config.GetProperty("wifiIpAddress").GetString().Should().Be("192.168.0.50");
        config.GetProperty("wifiPort").GetInt32().Should().Be(9101);
        config.GetProperty("paperWidth").GetString().Should().Be("80mm");
        config.GetProperty("itemPriceLayout").GetString().Should().Be("two-lines");
        config.GetProperty("printerCatalogId").GetString().Should().Be("generic-pos-80-wifi");
        config.GetProperty("printPhoneNumber").GetBoolean().Should().BeFalse();
        config.GetProperty("printAddress").GetBoolean().Should().BeFalse();
        config.GetProperty("printOrderNotes").GetBoolean().Should().BeFalse();
        config.GetProperty("printDeliveryDriver").GetBoolean().Should().BeFalse();
        config.GetProperty("printItemOptions").GetBoolean().Should().BeFalse();
    }

    [Theory]
    [InlineData("8.8.8.8")]
    [InlineData("printer.local")]
    [InlineData("192.168.0.")]
    public async Task SaveStoreConfig_ShouldRejectWifiAddressOutsideTheLocalNetwork(string ipAddress)
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var response = await client.PutAsJsonAsync("/api/printer-config/store", new
        {
            printerPresetId = Guid.NewGuid(),
            printerName = "Wi-Fi",
            wifiIpAddress = ipAddress,
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(65536)]
    public async Task SaveStoreConfig_ShouldRejectWifiPortOutsideTheTcpRange(int port)
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var response = await client.PutAsJsonAsync("/api/printer-config/store", new
        {
            printerPresetId = Guid.NewGuid(),
            printerName = "Wi-Fi",
            wifiPort = port,
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Theory]
    [InlineData("72mm")]
    [InlineData("80")]
    [InlineData("")]
    public async Task SaveStoreConfig_ShouldRejectPaperWidthsTheTicketLayoutCannotRender(string paperWidth)
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var response = await client.PutAsJsonAsync("/api/printer-config/store", new
        {
            printerPresetId = Guid.NewGuid(),
            printerName = "Generica",
            paperWidth,
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Theory]
    [InlineData("fixed")]
    [InlineData("TWO-LINES")]
    public async Task SaveStoreConfig_ShouldRejectUnknownItemPriceLayouts(string layout)
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var response = await client.PutAsJsonAsync("/api/printer-config/store", new
        {
            printerPresetId = Guid.NewGuid(),
            printerName = "Generica",
            itemPriceLayout = layout,
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Theory]
    [InlineData("android-bluetooth")]
    [InlineData("wifi")]
    [InlineData("local-agent")]
    [InlineData("browser-print")]
    [InlineData("mock")]
    public async Task SaveStoreConfig_ShouldRoundTripEveryConnectionTypeTheClientsImplement(string connectionType)
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var save = await client.PutAsJsonAsync("/api/printer-config/store", new StorePrinterConfigRequestDto
        {
            PrinterPresetId = Guid.NewGuid(),
            PrinterName = "Impressora",
            ConnectionType = connectionType,
        });

        save.StatusCode.Should().Be(HttpStatusCode.OK, await save.Content.ReadAsStringAsync());
        (await GetConfigAsync(client)).GetProperty("connectionType").GetString().Should().Be(connectionType);
    }

    [Fact]
    public async Task SaveStoreConfig_ShouldKeepTheConnectionTypeNull_WhenThePayloadOmitsIt()
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        // A client from before the field existed derives the transport from the preset, so the server
        // must store "not chosen" instead of inventing a transport that would override that preset.
        var save = await client.PutAsJsonAsync("/api/printer-config/store", new
        {
            printerPresetId = Guid.NewGuid(),
            printerName = "POS-58",
        });

        save.StatusCode.Should().Be(HttpStatusCode.OK, await save.Content.ReadAsStringAsync());
        (await GetConfigAsync(client)).GetProperty("connectionType").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task SaveStoreConfig_ShouldFoldAnEmptyConnectionTypeToNull()
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        // DataAnnotations lets "" through for an optional field; storing it would leave a value no
        // client understands, so it has to mean the same as omitting the field.
        var save = await client.PutAsJsonAsync("/api/printer-config/store", new
        {
            printerPresetId = Guid.NewGuid(),
            printerName = "POS-58",
            connectionType = "",
        });

        save.StatusCode.Should().Be(HttpStatusCode.OK, await save.Content.ReadAsStringAsync());
        (await GetConfigAsync(client)).GetProperty("connectionType").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Theory]
    [InlineData("bluetooth")]
    [InlineData("WIFI")]
    [InlineData("usb")]
    // Whitespace is neither "no choice" nor a transport, so it is rejected like any unknown value.
    [InlineData("  ")]
    // `$` in .NET matches before a trailing newline; the anchored regex must not accept this.
    [InlineData("wifi\n")]
    public async Task SaveStoreConfig_ShouldRejectConnectionTypesNoDeviceCanUse(string connectionType)
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var response = await client.PutAsJsonAsync("/api/printer-config/store", new
        {
            printerPresetId = Guid.NewGuid(),
            printerName = "Generica",
            connectionType,
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task WifiPrint_ShouldRejectAPortOutsideTheTcpRange_BeforeOpeningTheSocket()
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var response = await client.PostAsJsonAsync("/api/printer-config/wifi-print", new
        {
            ipAddress = "192.168.0.10",
            port = 70000,
            base64Data = "AA==",
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var body = await response.Content.ReadAsStringAsync();
        body.Should().Contain("Porta invalida.");
    }

    [Fact]
    public async Task WifiPrint_ShouldAnswerEveryRejectionWithAProblemDetailTheClientCanShow()
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var response = await client.PostAsJsonAsync("/api/printer-config/wifi-print", new
        {
            ipAddress = "8.8.8.8",
            port = 9100,
            base64Data = "AA==",
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        // ProblemDetailsMiddleware rewrites every 4xx, so the controller's text reaches the adapter
        // as `detail` — the field the frontend reads.
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("detail").GetString().Should().Contain("rede local");
    }

    [Fact]
    public async Task WifiPrint_ShouldRejectMalformedBase64AsABadRequestInsteadOfAFault()
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var response = await client.PostAsJsonAsync("/api/printer-config/wifi-print", new
        {
            ipAddress = "192.168.0.10",
            port = 9100,
            base64Data = "isto nao e base64",
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("detail").GetString().Should().Contain("base64");
    }

    [Fact]
    public async Task WifiPrint_ShouldRejectANegativePortInsteadOfSilentlyUsingTheDefault()
    {
        var client = await CreateAuthenticatedSellerAsync($"seller.{Guid.NewGuid():N}@urbeat.local");

        var response = await client.PostAsJsonAsync("/api/printer-config/wifi-print", new
        {
            ipAddress = "192.168.0.10",
            port = -1,
            base64Data = "AA==",
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("detail").GetString().Should().Contain("Porta invalida.");
    }

    private static async Task<JsonElement> GetConfigAsync(HttpClient client)
    {
        var response = await client.GetAsync("/api/printer-config/store");
        response.StatusCode.Should().Be(HttpStatusCode.OK, "the configuration was just saved");
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private async Task<HttpClient> CreateAuthenticatedSellerAsync(string email)
    {
        const string password = "SenhaForte123";
        var client = _factory.CreateClient(new() { AllowAutoRedirect = false });

        await _factory.RegisterSellerAsync(client, email, password, "Lojista Impressao");

        var login = await client.PostAsJsonAsync("/api/auth/login/seller", new LoginRequestDto
        {
            Email = email,
            Password = password,
        });
        login.StatusCode.Should().Be(HttpStatusCode.OK);

        var token = (await login.Content.ReadFromJsonAsync<AuthTokenResponseDto>())!.AccessToken;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        // The printer config is resolved through the caller's store, so the store must exist first.
        var store = await client.PostAsJsonAsync("/api/stores", new CreateStoreRequestDto
        {
            Name = $"Loja Impressao {Guid.NewGuid():N}",
            Slug = $"loja-impressao-{Guid.NewGuid():N}",
            PhoneNumber = "11982221111",
            CuisineType = "Pizza",
            MaxDeliveryRadiusKm = 5,
        });
        store.StatusCode.Should().Be(HttpStatusCode.Created, await store.Content.ReadAsStringAsync());

        return client;
    }
}
