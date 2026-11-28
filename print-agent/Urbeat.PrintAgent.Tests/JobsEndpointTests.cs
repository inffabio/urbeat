using System.Net;
using System.Net.Http.Json;
using System.Text;
using FluentAssertions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Urbeat.PrintAgent.Models;
using Urbeat.PrintAgent.Services;

namespace Urbeat.PrintAgent.Tests;

public class JobsEndpointTests
{
    [Fact]
    public async Task Post_print_test_then_get_jobs_returns_recorded_job_with_queued_status()
    {
        await using var fixture = new PrintAgentApiFactory();
        var client = await fixture.CreateAuthenticatedClientAsync();

        var testResponse = await client.PostAsJsonAsync("/print/test", new PrintTestRequest
        {
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Message = "hello"
        });

        testResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        var job = await testResponse.Content.ReadFromJsonAsync<PrintJobResult>();
        job.Should().NotBeNull();
        job!.Status.Should().Be("queued");
        job.JobId.Should().Be("42");

        var jobsResponse = await client.GetAsync("/jobs");
        jobsResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        var jobs = await jobsResponse.Content.ReadFromJsonAsync<List<PrintJobRecord>>();
        jobs.Should().HaveCount(1);
        jobs![0].Status.Should().Be("queued");
        jobs[0].JobId.Should().Be("42");
        jobs[0].PrinterName.Should().Be("POS-58 Balcao");
    }

    /// <summary>
    /// Contract test with the exact JSON body the dashboard sends (camelCase, item list, copies
    /// and role flags). It proves the agent binds the payload without any serializer configuration.
    /// </summary>
    [Fact]
    public async Task Post_print_order_with_the_dashboard_payload_renders_the_full_ticket()
    {
        await using var fixture = new PrintAgentApiFactory();
        var client = await fixture.CreateAuthenticatedClientAsync();

        const string json = """
            {
              "printerName": "POS-58 Balcao",
              "orderId": "order-contract",
              "operationKey": "order:contract:accept:seq:2",
              "printerProfile": "pos-58",
              "paperWidth": "58mm",
              "autoCut": false,
              "copies": 2,
              "printKitchenCopy": true,
              "printCounterCopy": true,
              "printCustomerReceipt": false,
              "footerText": "urbeat - obrigado",
              "order": {
                "orderId": "order-contract",
                "operationKey": "order:contract:accept:seq:2",
                "code": "URB-1",
                "customerName": "Maria",
                "customerPhoneNumber": "11999998888",
                "deliveryDriverName": "Ana Motoboy",
                "fulfillmentType": 1,
                "paymentMethod": 3,
                "itemsSummary": "1x Burger, 2x Coca",
                "items": [
                  { "name": "X-Burger", "quantity": 1, "unitPrice": 25 },
                  { "name": "Coca-Cola 350ml", "quantity": 2, "unitPrice": 7.9 }
                ],
                "total": 40.8,
                "createdAtUtc": "2026-11-27T12:00:00Z",
                "addressSummary": "Rua das Flores, 123, Centro",
                "notes": "Sem cebola"
              }
            }
            """;

        var response = await client.PostAsync(
            "/print/order",
            new StringContent(json, Encoding.UTF8, "application/json"));

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var result = await response.Content.ReadFromJsonAsync<PrintJobResult>();
        result!.Status.Should().Be("queued");

        var jobs = await client.GetFromJsonAsync<List<PrintJobRecord>>("/jobs");
        var rawText = jobs![0].RawText;

        rawText.Should().Contain("*** COZINHA ***");
        rawText.Should().Contain("*** BALCAO ***");
        rawText.Should().NotContain("*** CLIENTE ***");
        rawText.Should().Contain("Cliente: Maria");
        rawText.Should().Contain("Telefone: 11999998888");
        rawText.Should().Contain("Entregador: Ana Motoboy");
        rawText.Should().Contain("Pagamento: Dinheiro");
        rawText.Should().Contain("Tipo: Entrega");
        rawText.Should().Contain("Endereco: Rua das Flores, 123,");
        rawText.Should().Contain("Obs: Sem cebola");
        rawText.Should().Contain("X-Burger");
        rawText.Should().Contain("Coca-Cola 350ml");
        rawText.Should().Contain("TOTAL R$ 40,80");
        rawText.Should().Contain("urbeat - obrigado");
        rawText.Should().Contain("Via 1 de 2");
        rawText.Should().Contain("Via 2 de 2");
        CountOf(rawText, "PEDIDO #URB-1").Should().Be(4);
    }

    /// <summary>
    /// Contract test with the item detail fields the dashboard now sends for every item
    /// (variationName, weightGrams, optionNames, notes). The previous test above keeps the older
    /// payload as backward-compatibility proof: its ticket layout must not change.
    /// </summary>
    [Fact]
    public async Task Post_print_order_with_item_details_renders_the_kitchen_block()
    {
        await using var fixture = new PrintAgentApiFactory();
        var client = await fixture.CreateAuthenticatedClientAsync();

        const string json = """
            {
              "printerName": "POS-58 Balcao",
              "orderId": "order-detail",
              "operationKey": "order:detail:accept:seq:1",
              "printerProfile": "pos-58",
              "paperWidth": "58mm",
              "copies": 1,
              "printKitchenCopy": true,
              "printCounterCopy": false,
              "printCustomerReceipt": false,
              "order": {
                "orderId": "order-detail",
                "operationKey": "order:detail:accept:seq:1",
                "code": "URB-2",
                "customerName": "Joao",
                "fulfillmentType": 2,
                "paymentMethod": 3,
                "items": [
                  {
                    "name": "X-Burger",
                    "quantity": 1,
                    "unitPrice": 33,
                    "variationName": "Grande",
                    "optionNames": ["Bacon", "Cheddar"],
                    "notes": "sem cebola"
                  },
                  {
                    "name": "Picanha",
                    "quantity": 1,
                    "unitPrice": 60,
                    "weightGrams": 1500
                  }
                ],
                "total": 93,
                "createdAtUtc": "2026-11-27T12:00:00Z"
              }
            }
            """;

        var response = await client.PostAsync(
            "/print/order",
            new StringContent(json, Encoding.UTF8, "application/json"));

        response.StatusCode.Should().Be(HttpStatusCode.OK);

        var jobs = await client.GetFromJsonAsync<List<PrintJobRecord>>("/jobs");
        var rawText = jobs![0].RawText;

        rawText.Should().Contain("X-Burger (Grande)");
        rawText.Should().Contain("  + Bacon");
        rawText.Should().Contain("  + Cheddar");
        rawText.Should().Contain("  ! SEM CEBOLA");
        rawText.Should().Contain("Picanha (1,5 kg)");
        rawText.Should().Contain("Tipo: Retirada");
        rawText.Should().Contain("TOTAL R$ 93,00");
        CountOf(rawText, "PEDIDO #URB-2").Should().Be(1);
    }

    /// <summary>
    /// Contract test for the printer settings the seller dashboard now owns (store header, content
    /// toggles, paper width and item price layout). The JSON is exactly what the dashboard sends,
    /// camelCase included, so a rename on either side fails here instead of on a store's paper.
    /// </summary>
    [Fact]
    public async Task Post_print_order_with_dashboard_printer_settings_renders_the_configured_ticket()
    {
        await using var fixture = new PrintAgentApiFactory();
        var client = await fixture.CreateAuthenticatedClientAsync();

        const string json = """
            {
              "printerName": "Escpos 80mm",
              "orderId": "order-settings",
              "operationKey": "order:settings:accept:seq:1",
              "printerProfile": "thermal-80",
              "paperWidth": "80mm",
              "copies": 1,
              "printKitchenCopy": true,
              "printCounterCopy": false,
              "printCustomerReceipt": false,
              "printLogo": true,
              "storeName": "Pizzaria do Ze",
              "printPhoneNumber": false,
              "printAddress": false,
              "printOrderNotes": false,
              "printDeliveryDriver": false,
              "printItemOptions": false,
              "itemPriceLayout": "two-lines",
              "order": {
                "code": "URB-3",
                "customerName": "Maria",
                "customerPhoneNumber": "11999998888",
                "deliveryDriverName": "Ana Motoboy",
                "fulfillmentType": 1,
                "items": [
                  {
                    "name": "X-Burger",
                    "quantity": 1,
                    "unitPrice": 25,
                    "optionNames": ["Bacon"],
                    "notes": "sem cebola"
                  }
                ],
                "total": 25,
                "createdAtUtc": "2026-11-27T12:00:00Z",
                "addressSummary": "Rua das Flores, 123",
                "notes": "Sem cebola"
              }
            }
            """;

        var response = await client.PostAsync(
            "/print/order",
            new StringContent(json, Encoding.UTF8, "application/json"));

        response.StatusCode.Should().Be(HttpStatusCode.OK);

        var jobs = await client.GetFromJsonAsync<List<PrintJobRecord>>("/jobs");
        var rawText = jobs![0].RawText;

        rawText.Should().Contain("Pizzaria do Ze");
        rawText.Should().NotContain("Telefone:");
        rawText.Should().NotContain("Entregador:");
        rawText.Should().NotContain("Endereco:");
        rawText.Should().NotContain("Obs:");
        rawText.Should().NotContain("+ Bacon");
        rawText.Should().Contain("  ! SEM CEBOLA");
        rawText.Should().Contain(new string('-', 48));
        (rawText.Split('\n').Any(line => line.Length > 48)).Should().BeFalse();
    }

    /// <summary>
    /// The dashboard may keep a 58mm catalog profile and still select 80mm paper: the profile
    /// identifies the device (and the operation key), so the ticket layout has to follow
    /// `paperWidth`, not the profile.
    /// </summary>
    [Fact]
    public async Task Post_print_order_honours_the_dashboard_paper_width_over_the_profile()
    {
        await using var fixture = new PrintAgentApiFactory();
        var client = await fixture.CreateAuthenticatedClientAsync();

        var response = await client.PostAsJsonAsync("/print/order", new PrintOrderRequest
        {
            PrinterName = "POS-58 Balcao",
            OrderId = "order-paper-width",
            OperationKey = "order:paper-width:accept:seq:1",
            PrinterProfile = "pos-58",
            PaperWidth = "80mm",
            PrintKitchenCopy = true,
            Order = new PrintOrderPayload
            {
                Code = "URB-4",
                Items = [new PrintOrderItem { Name = "X-Burger", Quantity = 1, UnitPrice = 25m }],
                Total = 25m,
                CreatedAtUtc = "2026-11-27T12:00:00Z",
            },
        });

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var job = await response.Content.ReadFromJsonAsync<PrintJobResult>();

        job!.ProfileId.Should().Be("pos-58");
        job.PaperWidth.Should().Be("80mm");
        job.RawText.Should().Contain(new string('-', 48));
        job.RawText.Split('\n').Any(line => line.Length > 48).Should().BeFalse();
    }

    private static int CountOf(string text, string value) =>
        System.Text.RegularExpressions.Regex.Matches(
            text,
            System.Text.RegularExpressions.Regex.Escape(value)).Count;

    [Fact]
    public async Task Get_jobs_by_id_returns_record_or_not_found()
    {
        await using var fixture = new PrintAgentApiFactory();
        var client = await fixture.CreateAuthenticatedClientAsync();

        await client.PostAsJsonAsync("/print/test", new PrintTestRequest
        {
            PrinterName = "X",
            PrinterProfile = "pos-58"
        });

        var list = await client.GetFromJsonAsync<List<PrintJobRecord>>("/jobs");
        var id = list![0].Id;

        var found = await client.GetAsync($"/jobs/{id}");
        found.StatusCode.Should().Be(HttpStatusCode.OK);

        var missing = await client.GetAsync("/jobs/does-not-exist");
        missing.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Jobs_endpoints_require_the_local_token()
    {
        await using var fixture = new PrintAgentApiFactory();
        var anonymous = fixture.CreateClient();
        var authenticated = await fixture.CreateAuthenticatedClientAsync();

        (await anonymous.GetAsync("/jobs")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await anonymous.GetAsync("/config")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await anonymous.GetAsync("/printers")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        var wrongToken = fixture.CreateClient();
        wrongToken.DefaultRequestHeaders.TryAddWithoutValidation("X-Urbeat-Local-Token", "wrong");
        (await wrongToken.GetAsync("/jobs")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        (await authenticated.GetAsync("/jobs")).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Pair_requires_allowed_origin_and_pair_header()
    {
        await using var fixture = new PrintAgentApiFactory();
        var client = fixture.CreateClient();

        var withoutHeader = new HttpRequestMessage(HttpMethod.Post, "/pair").WithAllowedOrigin();
        (await client.SendAsync(withoutHeader)).StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var badOrigin = new HttpRequestMessage(HttpMethod.Post, "/pair");
        badOrigin.Headers.TryAddWithoutValidation("Origin", "https://evil.example");
        badOrigin.Headers.TryAddWithoutValidation("X-Urbeat-Pair", "1");
        (await client.SendAsync(badOrigin)).StatusCode.Should().Be(HttpStatusCode.Forbidden);

        var valid = new HttpRequestMessage(HttpMethod.Post, "/pair").WithAllowedOrigin();
        valid.Headers.TryAddWithoutValidation("X-Urbeat-Pair", "1");
        var validResponse = await client.SendAsync(valid);
        validResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        var pair = await validResponse.Content.ReadFromJsonAsync<PairAgentResponse>();
        pair!.Token.Should().NotBeNullOrWhiteSpace();
    }

    private sealed class PrintAgentApiFactory : WebApplicationFactory<Program>
    {
        private readonly string _configPath = Path.Combine(Path.GetTempPath(), $"urbeat-print-agent-{Guid.NewGuid():N}.json");
        private readonly string _jobsPath = Path.Combine(Path.GetTempPath(), $"urbeat-print-agent-jobs-{Guid.NewGuid():N}.json");

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.ConfigureAppConfiguration((_, config) =>
            {
                config.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Agent:ConfigPath"] = _configPath,
                    ["Agent:JobsPath"] = _jobsPath
                });
            });

            builder.ConfigureTestServices(services =>
            {
                services.AddSingleton<ILocalPrinterDiscovery, TestPrinterDiscovery>();
                services.AddSingleton<ILocalPrintExecutor, FakePrintExecutor>();
            });
        }

        protected override void Dispose(bool disposing)
        {
            base.Dispose(disposing);

            if (File.Exists(_configPath)) File.Delete(_configPath);
            if (File.Exists(_jobsPath)) File.Delete(_jobsPath);
        }
    }

    private sealed class FakePrintExecutor : ILocalPrintExecutor
    {
        public Task<LocalPrintExecutionResult> PrintRawTextAsync(string printerName, string rawText, CancellationToken cancellationToken)
        {
            return Task.FromResult(new LocalPrintExecutionResult
            {
                Outcome = PrintOutcome.Queued,
                JobId = "42",
                Message = "queued"
            });
        }
    }
}
