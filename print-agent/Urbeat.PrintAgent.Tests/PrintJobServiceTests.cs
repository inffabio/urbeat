using System.Text.RegularExpressions;
using FluentAssertions;
using Urbeat.PrintAgent.Models;
using Urbeat.PrintAgent.Services;
using Urbeat.PrintAgent.Storage;

namespace Urbeat.PrintAgent.Tests;

public class PrintJobServiceTests
{
    private static int Count(string text, string value) => Regex.Matches(text, Regex.Escape(value)).Count;

    private static PrintOrderPayload FullOrder() => new()
    {
        Code = "URB-100",
        CustomerName = "Maria Silva",
        CustomerPhoneNumber = "11999998888",
        DeliveryDriverName = "Ana Motoboy",
        PaymentMethod = 5,
        FulfillmentType = 1,
        Items = new List<PrintOrderItem>
        {
            new() { Name = "X-Burger", Quantity = 1, UnitPrice = 25m },
            new() { Name = "Coca-Cola 350ml", Quantity = 2, UnitPrice = 7.9m }
        },
        Total = 40.8m,
        CreatedAtUtc = "2026-11-27T12:00:00Z",
        AddressSummary = "Rua das Flores, 123, Centro, Sao Paulo",
        Notes = "Sem cebola. Tocar a campainha."
    };

    private sealed class FakePrintExecutor : ILocalPrintExecutor
    {
        private readonly PrintOutcome _outcome;
        private readonly string? _jobId;

        public FakePrintExecutor(PrintOutcome outcome, string? jobId = null)
        {
            _outcome = outcome;
            _jobId = jobId;
        }

        public Task<LocalPrintExecutionResult> PrintRawTextAsync(string printerName, string rawText, CancellationToken cancellationToken)
        {
            return Task.FromResult(new LocalPrintExecutionResult
            {
                Outcome = _outcome,
                JobId = _jobId,
                Message = $"{_outcome}:{printerName}"
            });
        }
    }

    private sealed class CountingPrintExecutor : ILocalPrintExecutor
    {
        public int Calls { get; private set; }

        public Task<LocalPrintExecutionResult> PrintRawTextAsync(string printerName, string rawText, CancellationToken cancellationToken)
        {
            Calls++;
            return Task.FromResult(new LocalPrintExecutionResult
            {
                Outcome = PrintOutcome.Queued,
                JobId = "42",
                Message = "queued"
            });
        }
    }

    [Fact]
    public async Task BuildOrderJobAsync_uses_pos_58_without_auto_cut_by_default()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));
        var request = new PrintOrderRequest
        {
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            PaperWidth = "58mm",
            AutoCut = false,
            Order = new PrintOrderPayload
            {
                Code = "1024",
                Total = 25m,
                CreatedAtUtc = "2026-08-04T12:00:00Z"
            }
        };

        var job = await service.BuildOrderJobAsync(request, CancellationToken.None);

        job.ProfileId.Should().Be("pos-58");
        job.AutoCut.Should().BeFalse();
        job.RawText.Should().Contain("1024");
        job.Status.Should().Be("queued");
        job.JobId.Should().Be("42");
        job.Message.Should().Be("Queued:POS-58 Balcao");
    }

    [Theory]
    [InlineData(PrintOutcome.Queued, "queued")]
    [InlineData(PrintOutcome.Sent, "sent")]
    [InlineData(PrintOutcome.Failed, "failed")]
    [InlineData(PrintOutcome.Unknown, "unknown")]
    public async Task BuildTestJobAsync_maps_outcome_to_honest_status(PrintOutcome outcome, string expectedStatus)
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(outcome));

        var job = await service.BuildTestJobAsync(new PrintTestRequest
        {
            PrinterName = "X",
            PrinterProfile = "pos-58"
        }, CancellationToken.None);

        job.Status.Should().Be(expectedStatus);
    }

    [Fact]
    public async Task BuildTestJobAsync_lays_out_for_the_requested_width_even_on_a_58mm_profile()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));

        var job = await service.BuildTestJobAsync(new PrintTestRequest
        {
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            PaperWidth = "80mm",
            Message = new string('a', 40)
        }, CancellationToken.None);

        job.PaperWidth.Should().Be("80mm");
        // 40 characters wrap on 32 columns but fit on 48; the test page must follow the dashboard.
        job.RawText.Should().Contain(new string('a', 40));
    }

    [Fact]
    public async Task BuildTestJobAsync_falls_back_to_the_profile_when_no_width_is_sent()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));

        // Older dashboards omit `paperWidth`; the profile keeps deciding, exactly as before.
        var job = await service.BuildTestJobAsync(new PrintTestRequest
        {
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "thermal-80"
        }, CancellationToken.None);

        job.PaperWidth.Should().Be("80mm");
        job.RawText.Split('\n').Should().OnlyContain(line => line.Length <= 48);
    }

    [Fact]
    public async Task BuildOrderJobAsync_reports_the_failed_job_width_as_requested()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Failed));

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-failed-width",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            PaperWidth = "80mm",
            Order = FullOrder()
        }, CancellationToken.None);

        job.Status.Should().Be("failed");
        job.PaperWidth.Should().Be("80mm");
    }

    [Fact]
    public async Task BuildOrderJobAsync_prints_the_assigned_driver_name()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));
        var request = new PrintOrderRequest
        {
            OrderId = "order-driver",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            PaperWidth = "58mm",
            Order = new PrintOrderPayload
            {
                Code = "URB-1",
                Total = 25m,
                CreatedAtUtc = "2026-08-04T12:00:00Z",
                DeliveryDriverName = "Ana Motoboy"
            }
        };

        var job = await service.BuildOrderJobAsync(request, CancellationToken.None);

        job.RawText.Should().Contain("Ana Motoboy");
        job.RawText.Should().Contain("ENTREGADOR");
    }

    [Fact]
    public async Task BuildOrderJobAsync_keeps_the_legacy_receipt_when_no_driver_is_informed()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));
        var request = new PrintOrderRequest
        {
            OrderId = "order-without-driver",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            PaperWidth = "58mm",
            Order = new PrintOrderPayload
            {
                Code = "URB-2",
                Total = 10m,
                CreatedAtUtc = "2026-08-04T12:00:00Z"
            }
        };

        var job = await service.BuildOrderJobAsync(request, CancellationToken.None);

        job.RawText.Should().Contain("PEDIDO URB-2");
        job.RawText.Should().NotContain("ENTREGADOR");
    }

    [Fact]
    public async Task BuildOrderJobAsync_records_job_in_store_with_honest_status()
    {
        var store = new PrintJobStore();
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Failed, "7"), store);

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            PrinterName = "Broken",
            PrinterProfile = "pos-58",
            Order = new PrintOrderPayload { Code = "9" }
        }, CancellationToken.None);

        var records = store.List();

        records.Should().HaveCount(1);
        records[0].Status.Should().Be("failed");
        records[0].JobId.Should().Be("7");
        records[0].PrinterName.Should().Be("Broken");
        job.Status.Should().Be("failed");
    }

    [Fact]
    public async Task BuildOrderJobAsync_does_not_submit_same_order_twice()
    {
        var executor = new CountingPrintExecutor();
        var service = new PrintJobService(new TestPrinterDiscovery(), executor, new PrintJobStore());
        var request = new PrintOrderRequest
        {
            OrderId = "order-1",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Order = new PrintOrderPayload { Code = "URB-12345678" }
        };

        var first = await service.BuildOrderJobAsync(request, CancellationToken.None);
        var second = await service.BuildOrderJobAsync(request, CancellationToken.None);

        executor.Calls.Should().Be(1);
        second.JobId.Should().Be(first.JobId);
        second.Status.Should().Be(first.Status);
    }

    [Fact]
    public async Task BuildOrderJobAsync_rejects_a_printer_that_is_not_installed()
    {
        var executor = new CountingPrintExecutor();
        var service = new PrintJobService(new TestPrinterDiscovery("Another printer"), executor, new PrintJobStore());

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-1",
            PrinterName = "Missing printer",
            PrinterProfile = "pos-58",
            Order = new PrintOrderPayload { Code = "URB-1" }
        }, CancellationToken.None);

        executor.Calls.Should().Be(0);
        job.Status.Should().Be("failed");
        job.Message.Should().Contain("não está instalada");
        job.Message.Should().Contain("machine-wide");
    }

    [Fact]
    public async Task BuildOrderJobAsync_prints_full_ticket_with_items_and_total()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-full",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            FooterText = "Obrigado pela preferencia.",
            Order = FullOrder()
        }, CancellationToken.None);

        var text = job.RawText;
        text.Should().Contain("PEDIDO #URB-100");
        text.Should().Contain("Cliente: Maria Silva");
        text.Should().Contain("Telefone: 11999998888");
        text.Should().Contain("Entregador: Ana Motoboy");
        text.Should().Contain("Pagamento: Pix na maquininha");
        text.Should().Contain("Tipo: Entrega");
        text.Should().Contain("Endereco: Rua das Flores, 123,");
        text.Should().Contain("Obs: Sem cebola. Tocar a");
        text.Should().Contain("X-Burger");
        text.Should().Contain("  1 x R$ 25,00 = R$ 25,00");
        text.Should().Contain("  2 x R$ 7,90 = R$ 15,80");
        text.Should().Contain("TOTAL R$ 40,80");
        text.Should().Contain("Obrigado pela preferencia.");
        text.Should().Contain(new string('-', 32));
        text.Should().NotContain("UTC 2026");
    }

    [Fact]
    public async Task BuildOrderJobAsync_prints_one_document_per_copy_and_role_in_a_single_spooler_call()
    {
        var executor = new CountingPrintExecutor();
        var service = new PrintJobService(new TestPrinterDiscovery(), executor, new PrintJobStore());

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-roles",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Copies = 2,
            PrintKitchenCopy = true,
            PrintCounterCopy = true,
            Order = FullOrder()
        }, CancellationToken.None);

        executor.Calls.Should().Be(1);
        Count(job.RawText, "*** COZINHA ***").Should().Be(2);
        Count(job.RawText, "*** BALCAO ***").Should().Be(2);
        Count(job.RawText, "PEDIDO #URB-100").Should().Be(4);
        job.RawText.Should().Contain("Via 1 de 2");
        job.RawText.Should().Contain("Via 2 de 2");
    }

    [Fact]
    public async Task BuildOrderJobAsync_prints_a_single_document_when_no_role_is_enabled()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-no-role",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Order = FullOrder()
        }, CancellationToken.None);

        Count(job.RawText, "PEDIDO #URB-100").Should().Be(1);
        job.RawText.Should().NotContain("***");
        job.RawText.Should().NotContain("Via ");
    }

    [Theory]
    [InlineData(100, 5)]
    [InlineData(0, 1)]
    [InlineData(-3, 1)]
    public async Task BuildOrderJobAsync_clamps_copies_between_one_and_five(int copies, int expectedDocuments)
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = $"order-copies-{copies}",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Copies = copies,
            PrintKitchenCopy = true,
            Order = FullOrder()
        }, CancellationToken.None);

        Count(job.RawText, "PEDIDO #URB-100").Should().Be(expectedDocuments);
    }

    [Fact]
    public async Task BuildOrderJobAsync_falls_back_to_items_summary_when_items_are_absent()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-summary",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Order = new PrintOrderPayload
            {
                Code = "URB-SUM",
                CustomerName = "Joao",
                ItemsSummary = "2x Burger, 1x Coca",
                Total = 40.8m,
                CreatedAtUtc = "2026-11-27T12:00:00Z"
            }
        }, CancellationToken.None);

        job.RawText.Should().Contain("2x Burger, 1x Coca");
        job.RawText.Should().Contain("Cliente: Joao");
        job.RawText.Should().Contain("TOTAL R$ 40,80");
        job.RawText.Should().NotContain("UTC 2026");
    }

    [Fact]
    public async Task BuildOrderJobAsync_keeps_the_legacy_body_when_there_is_neither_items_nor_summary()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-legacy",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Order = new PrintOrderPayload
            {
                Code = "URB-L",
                DeliveryDriverName = "Ana",
                Total = 10m,
                CreatedAtUtc = "2026-11-27T12:00:00Z"
            }
        }, CancellationToken.None);

        job.RawText.Should().Contain("PEDIDO URB-L");
        job.RawText.Should().Contain("ENTREGADOR Ana");
        job.RawText.Should().Contain("TOTAL 10.00");
        job.RawText.Should().Contain("UTC 2026-11-27T12:00:00Z");
        job.RawText.Should().NotContain("Cliente:");
    }

    [Fact]
    public async Task BuildOrderJobAsync_sanitizes_control_characters_from_every_field()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));
        var order = FullOrder();
        order.Code = "12\u001B34";
        order.CustomerName = "Ana\r\nBomba";
        order.Notes = "a\n\u0007b";

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-sanitized",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Order = order
        }, CancellationToken.None);

        job.RawText.Should().Contain("PEDIDO #1234");
        job.RawText.Should().Contain("Cliente: Ana Bomba");
        job.RawText.Should().Contain("Obs: a b");
        job.RawText.Should().NotContain("\u001B");
        job.RawText.Should().NotContain("\u0007");
        job.RawText.Should().NotContain("\r");
    }

    [Fact]
    public async Task BuildOrderJobAsync_wraps_long_names_and_notes_within_the_paper_width()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));
        var order = FullOrder();
        order.Items![0].Name = "Hamburguer artesanal com queijo cheddar, bacon crocante e molho especial da casa";
        order.Notes = string.Join(" ", Enumerable.Repeat("muito", 40));

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-wrap",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Order = order
        }, CancellationToken.None);

        job.RawText.Split('\n').Should().OnlyContain(line => line.Length <= 32);
        job.RawText.Should().Contain("...");
    }

    private static PrintOrderRequest DetailOrderRequest(string orderId, params PrintOrderItem[] items) => new()
    {
        OrderId = orderId,
        PrinterName = "POS-58 Balcao",
        PrinterProfile = "pos-58",
        Order = new PrintOrderPayload
        {
            Code = "URB-D",
            CustomerName = "Joao",
            FulfillmentType = 2,
            Items = items.ToList(),
            Total = 33m,
            CreatedAtUtc = "2026-11-27T12:00:00Z"
        }
    };

    private static async Task<string> RenderDetailTicketAsync(string orderId, params PrintOrderItem[] items)
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));
        var job = await service.BuildOrderJobAsync(DetailOrderRequest(orderId, items), CancellationToken.None);
        return job.RawText;
    }

    [Fact]
    public async Task BuildOrderJobAsync_prints_the_item_variation_options_and_note()
    {
        var text = await RenderDetailTicketAsync("order-item-detail", new PrintOrderItem
        {
            Name = "X-Burger",
            Quantity = 1,
            UnitPrice = 33m,
            VariationName = "Grande",
            OptionNames = new List<string> { "Bacon", "Cheddar" },
            Notes = "sem cebola"
        });

        text.Should().Contain("X-Burger (Grande)");
        text.Should().Contain("  + Bacon");
        text.Should().Contain("  + Cheddar");
        text.Should().Contain("  ! SEM CEBOLA");
        text.Should().Contain("  1 x R$ 33,00 = R$ 33,00");
        text.Should().Contain("Tipo: Retirada");
    }

    [Fact]
    public async Task BuildOrderJobAsync_prints_the_weight_as_an_item_qualifier()
    {
        var text = await RenderDetailTicketAsync("order-item-weight", new PrintOrderItem
        {
            Name = "Picanha",
            Quantity = 1,
            UnitPrice = 60m,
            WeightGrams = 1500
        });

        text.Should().Contain("Picanha (1,5 kg)");
    }

    [Fact]
    public async Task BuildOrderJobAsync_keeps_the_bare_item_line_when_the_item_has_no_details()
    {
        var text = await RenderDetailTicketAsync("order-item-bare", new PrintOrderItem
        {
            Name = "X-Burger",
            Quantity = 1,
            UnitPrice = 25m
        });

        text.Should().Contain("X-Burger");
        text.Should().NotContain("  + ");
        text.Should().NotContain("  ! ");
        text.Should().NotContain("(");
    }

    [Fact]
    public async Task BuildOrderJobAsync_caps_the_option_lines_and_announces_the_remainder()
    {
        var text = await RenderDetailTicketAsync("order-item-options-cap", new PrintOrderItem
        {
            Name = "Combo",
            Quantity = 1,
            UnitPrice = 50m,
            OptionNames = Enumerable.Range(1, 6).Select(index => $"Opcao {index}").ToList()
        });

        text.Should().Contain("  + Opcao 4");
        text.Should().NotContain("  + Opcao 5");
        text.Should().Contain("  (+2 opcoes nao impressas)");
    }

    [Fact]
    public async Task BuildOrderJobAsync_sanitizes_option_and_note_input()
    {
        var text = await RenderDetailTicketAsync("order-item-sanitized", new PrintOrderItem
        {
            Name = "X-Burger",
            Quantity = 1,
            UnitPrice = 25m,
            OptionNames = new List<string> { "Bacon\r\n\u001B@", "  " },
            Notes = "sem\ncebola\u0007"
        });

        text.Should().Contain("  + Bacon @");
        text.Should().Contain("  ! SEM CEBOLA");
        text.Should().NotContain("\u001B");
        text.Should().NotContain("\u0007");
        text.Should().NotContain("\r");
        text.Split('\n').Should().OnlyContain(line => line.Length <= 32);
    }

    [Fact]
    public async Task BuildOrderJobAsync_wraps_a_long_item_note_over_two_lines()
    {
        var text = await RenderDetailTicketAsync("order-item-long-note", new PrintOrderItem
        {
            Name = "X-Burger",
            Quantity = 1,
            UnitPrice = 25m,
            Notes = string.Join(" ", Enumerable.Repeat("sem", 60))
        });

        var noteLines = text.Split('\n').Where(line => line.Contains("SEM")).ToList();
        noteLines.Should().HaveCount(2);
        noteLines[^1].Should().EndWith("...");
        text.Split('\n').Should().OnlyContain(line => line.Length <= 32);
    }

    [Fact]
    public async Task BuildOrderJobAsync_wraps_a_long_item_name_over_two_lines()
    {
        var text = await RenderDetailTicketAsync("order-item-long-name", new PrintOrderItem
        {
            Name = "X-Burger Especial da Casa com Bacon e Cheddar",
            Quantity = 1,
            UnitPrice = 40m
        });

        // Same break the dashboard ESC/POS adapters produce, so both paths print the same ticket.
        text.Should().Contain("X-Burger Especial da Casa com\nBacon e Cheddar");
    }

    [Fact]
    public async Task BuildOrderJobAsync_splits_the_price_line_when_it_exceeds_the_width()
    {
        var text = await RenderDetailTicketAsync("order-item-wide-price", new PrintOrderItem
        {
            Name = "X-Burger",
            Quantity = 10,
            UnitPrice = 1234.5m
        });

        text.Should().Contain($"  10 x R$ 1.234,50\n{new string(' ', 20)}R$ 12.345,00");
    }

    [Fact]
    public async Task BuildOrderJobAsync_uses_48_columns_for_the_80mm_profile()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-80mm",
            PrinterName = "EPSON TM-T20",
            PrinterProfile = "thermal-80",
            Order = FullOrder()
        }, CancellationToken.None);

        job.PaperWidth.Should().Be("80mm");
        job.RawText.Should().Contain(new string('-', 48));
        job.RawText.Should().NotContain(new string('-', 49));
        job.RawText.Split('\n').Should().OnlyContain(line => line.Length <= 48);
    }

    [Fact]
    public async Task BuildOrderJobAsync_lays_out_for_the_requested_width_even_on_a_58mm_profile()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));

        // Catalog profile stays 58mm (it identifies the device and the operation key), but the seller
        // selected 80mm paper — the job must print and report the width the dashboard shows.
        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-58-profile-80-paper",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            PaperWidth = "80mm",
            Order = FullOrder()
        }, CancellationToken.None);

        job.ProfileId.Should().Be("pos-58");
        job.PaperWidth.Should().Be("80mm");
        job.RawText.Should().Contain(new string('-', 48));
        job.RawText.Split('\n').Should().OnlyContain(line => line.Length <= 48);
    }

    [Fact]
    public async Task BuildOrderJobAsync_keeps_the_header_within_the_paper_width_for_a_long_code()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));
        var order = FullOrder();
        order.Code = new string('9', 60);

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-long-code",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Order = order
        }, CancellationToken.None);

        job.RawText.Split('\n').Should().OnlyContain(line => line.Length <= 32);
        job.RawText.Should().Contain("PEDIDO #");
    }

    [Fact]
    public async Task BuildOrderJobAsync_marks_items_dropped_by_the_item_cap()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));
        var order = FullOrder();
        order.Items = Enumerable.Range(1, 55)
            .Select(index => new PrintOrderItem { Name = $"Item {index}", Quantity = 1, UnitPrice = 1m })
            .ToList();

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-many-items",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Order = order
        }, CancellationToken.None);

        job.RawText.Should().Contain("Item 50");
        job.RawText.Should().NotContain("Item 51");
        job.RawText.Should().Contain("(+5 itens nao impressos)");
    }

    [Fact]
    public async Task BuildOrderJobAsync_splits_the_item_detail_when_it_does_not_fit_the_width()
    {
        var service = new PrintJobService(new TestPrinterDiscovery(), new FakePrintExecutor(PrintOutcome.Queued, "42"));

        var job = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-wide-detail",
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Order = new PrintOrderPayload
            {
                Code = "URB-W",
                Items = new List<PrintOrderItem>
                {
                    new() { Name = "Item caro", Quantity = 1, UnitPrice = 9_999_999m }
                },
                Total = 9_999_999m
            }
        }, CancellationToken.None);

        var lines = job.RawText.Split('\n');
        lines.Should().Contain("  1 x R$ 9.999.999,00");
        lines.Should().Contain(line => line.EndsWith("R$ 9.999.999,00") && line.StartsWith("  "));
        lines.Should().NotContain(line => line.Contains(" = ") && line.Length > 32);
    }

    [Fact]
    public async Task BuildTestJobAsync_honors_copies_and_footer_in_one_spooler_call()
    {
        var executor = new CountingPrintExecutor();
        var service = new PrintJobService(new TestPrinterDiscovery(), executor, new PrintJobStore());

        var job = await service.BuildTestJobAsync(new PrintTestRequest
        {
            PrinterName = "POS-58 Balcao",
            PrinterProfile = "pos-58",
            Copies = 2,
            FooterText = "urbeat teste"
        }, CancellationToken.None);

        executor.Calls.Should().Be(1);
        Count(job.RawText, "URBEAT TESTE").Should().Be(2);
        job.RawText.Should().Contain("urbeat teste");
        job.RawText.Should().Contain("Via 2 de 2");
    }

    [Fact]
    public async Task BuildOrderJobAsync_does_not_reprint_after_agent_restart()
    {
        var path = Path.Combine(Path.GetTempPath(), $"urbeat-print-agent-jobs-{Guid.NewGuid():N}.json");

        try
        {
            var request = new PrintOrderRequest
            {
                OrderId = "order-restart",
                OperationKey = "order:order-restart:accept:2026-10-19T12:00:00Z:seq:2:printer:POS-58:profile:pos-58",
                PrinterName = "POS-58",
                PrinterProfile = "pos-58",
                Order = new PrintOrderPayload { Code = "URB-RESTART" }
            };

            var firstExecutor = new CountingPrintExecutor();
            var firstService = new PrintJobService(new TestPrinterDiscovery(), firstExecutor, new PrintJobStore(path));
            var first = await firstService.BuildOrderJobAsync(request, CancellationToken.None);

            var secondExecutor = new CountingPrintExecutor();
            var restartedService = new PrintJobService(new TestPrinterDiscovery(), secondExecutor, new PrintJobStore(path));
            var second = await restartedService.BuildOrderJobAsync(request, CancellationToken.None);

            firstExecutor.Calls.Should().Be(1);
            secondExecutor.Calls.Should().Be(0);
            second.Status.Should().Be(first.Status);
            second.JobId.Should().Be(first.JobId);
        }
        finally
        {
            if (File.Exists(path)) File.Delete(path);
        }
    }

    [Fact]
    public async Task BuildOrderJobAsync_never_auto_resends_an_ambiguous_operation()
    {
        var store = new PrintJobStore();
        var ambiguous = new PrintJobRecord
        {
            Status = "ambiguous",
            OperationKey = "key-ambiguous",
            PrinterName = "POS-58",
            ProfileId = "pos-58",
            Kind = "order",
            RawText = "PEDIDO AMBIGUO",
            AttemptCount = 1,
            Message = "Resultado físico desconhecido."
        };
        store.Add(ambiguous);
        var executor = new CountingPrintExecutor();
        var service = new PrintJobService(new TestPrinterDiscovery(), executor, store);

        var result = await service.BuildOrderJobAsync(new PrintOrderRequest
        {
            OrderId = "order-ambiguous",
            OperationKey = "key-ambiguous",
            PrinterName = "POS-58",
            PrinterProfile = "pos-58",
            Order = new PrintOrderPayload { Code = "URB-AMBIGUOUS" }
        }, CancellationToken.None);

        executor.Calls.Should().Be(0);
        result.Status.Should().Be("ambiguous");
        result.Message.Should().Contain("desconhecido");
    }

    [Fact]
    public async Task RetryJobAsync_explicitly_resends_an_ambiguous_job()
    {
        var store = new PrintJobStore();
        var ambiguous = new PrintJobRecord
        {
            Status = "ambiguous",
            OperationKey = "key-explicit",
            PrinterName = "POS-58",
            ProfileId = "pos-58",
            Kind = "order",
            RawText = "PEDIDO EXPLICITO",
            AttemptCount = 1,
            Message = "Resultado físico desconhecido."
        };
        store.Add(ambiguous);
        var executor = new CountingPrintExecutor();
        var service = new PrintJobService(new TestPrinterDiscovery(), executor, store);

        var result = await service.RetryJobAsync(ambiguous.Id, CancellationToken.None);

        executor.Calls.Should().Be(1);
        result!.Status.Should().Be("queued");
        store.Get(ambiguous.Id)!.AttemptCount.Should().Be(2);
    }

    [Fact]
    public async Task RetryJobAsync_keeps_the_paper_width_the_job_was_laid_out_for()
    {
        var store = new PrintJobStore();
        var failed = new PrintJobRecord
        {
            Status = "failed",
            OperationKey = "key-width",
            PrinterName = "POS-58",
            ProfileId = "pos-58",
            PaperWidth = "80mm",
            Kind = "order",
            RawText = "PEDIDO 80 COLUNAS",
            Message = "paper jam"
        };
        store.Add(failed);
        var service = new PrintJobService(new TestPrinterDiscovery(), new CountingPrintExecutor(), store);

        var result = await service.RetryJobAsync(failed.Id, CancellationToken.None);

        // The retry replays the stored raw text; reporting the profile width instead would claim 58mm
        // for text laid out over 48 columns.
        result!.PaperWidth.Should().Be("80mm");
    }

    [Fact]
    public async Task RetryJobAsync_falls_back_to_the_profile_for_a_legacy_record_without_a_width()
    {
        var store = new PrintJobStore();
        var failed = new PrintJobRecord
        {
            Status = "failed",
            OperationKey = "key-legacy",
            PrinterName = "EPSON TM-T20",
            ProfileId = "thermal-80",
            Kind = "order",
            RawText = "PEDIDO LEGADO",
            Message = "paper jam"
        };
        store.Add(failed);
        var service = new PrintJobService(new TestPrinterDiscovery(), new CountingPrintExecutor(), store);

        var result = await service.RetryJobAsync(failed.Id, CancellationToken.None);

        // A record persisted before `PrintJobRecord.PaperWidth` existed serializes as empty.
        result!.PaperWidth.Should().Be("80mm");
    }

    [Fact]
    public async Task BuildOrderJobAsync_retries_a_previously_failed_operation_without_duplicating_the_record()
    {
        var store = new PrintJobStore();
        var executor = new CountingPrintExecutor();
        var service = new PrintJobService(new TestPrinterDiscovery(), executor, store);
        var request = new PrintOrderRequest
        {
            OrderId = "order-retry",
            OperationKey = "key-retry",
            PrinterName = "POS-58",
            PrinterProfile = "pos-58",
            Order = new PrintOrderPayload { Code = "URB-RETRY" }
        };

        var failed = new PrintJobRecord
        {
            Status = "failed",
            OperationKey = "key-retry",
            PrinterName = "POS-58",
            ProfileId = "pos-58",
            Kind = "order",
            CreatedAtUtc = "2026-10-19T12:00:00Z",
            Message = "paper jam"
        };
        store.Add(failed);

        var result = await service.BuildOrderJobAsync(request, CancellationToken.None);

        executor.Calls.Should().Be(1);
        result.Status.Should().Be("queued");
        var records = store.List();
        records.Should().ContainSingle();
        records[0].Id.Should().Be(failed.Id);
        records[0].AttemptCount.Should().Be(2);
    }
}
