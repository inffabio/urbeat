using FluentAssertions;
using Urbeat.PrintAgent.Models;
using Urbeat.PrintAgent.Services;

namespace Urbeat.PrintAgent.Tests;

public class OrderTicketFormatterTests
{
    [Theory]
    [InlineData(0, "R$ 0,00")]
    [InlineData(7.9, "R$ 7,90")]
    [InlineData(25, "R$ 25,00")]
    [InlineData(1234.5, "R$ 1.234,50")]
    [InlineData(1234567.89, "R$ 1.234.567,89")]
    public void FormatBrl_is_deterministic_and_grouped(decimal value, string expected)
    {
        OrderTicketFormatter.FormatBrl(value).Should().Be(expected);
    }

    [Fact]
    public void FormatBrl_never_emits_a_non_breaking_space()
    {
        var text = OrderTicketFormatter.FormatBrl(1234.5m);

        // A culture-aware "C" format inserts U+00A0 between "R$" and the number, which breaks
        // column counting on a fixed-width printer.
        text.All(character => character is >= ' ' and <= '~').Should().BeTrue();
        text.Should().Be("R$ 1.234,50");
    }

    [Fact]
    public void Wrap_never_exceeds_the_width_and_hard_splits_long_words()
    {
        const string value = "Rua das Flores AvenidaMuitoCompridaSemEspacosParaQuebrar 123";

        var lines = OrderTicketFormatter.Wrap(value, 20, 10);

        lines.Should().NotBeEmpty();
        lines.Should().OnlyContain(line => line.Length <= 20);
        string.Join("", lines).Replace(" ", "").Should().Contain("AvenidaMuitoComprida");
    }

    [Fact]
    public void Wrap_truncates_with_an_ellipsis_when_the_line_limit_is_hit()
    {
        var value = string.Join(" ", Enumerable.Repeat("palavra", 40));

        var lines = OrderTicketFormatter.Wrap(value, 20, 2);

        lines.Should().HaveCount(2);
        lines[^1].Should().EndWith("...");
        lines.Should().OnlyContain(line => line.Length <= 20);
    }

    [Fact]
    public void FoldToAscii_removes_accents_and_replaces_wide_characters()
    {
        OrderTicketFormatter.FoldToAscii("Ação 北京").Should().Be("Acao ??");
        OrderTicketFormatter.FoldToAscii("Entregador João").Should().Be("Entregador Joao");
    }

    [Fact]
    public void FoldToAscii_converts_non_breaking_spaces_to_regular_spaces()
    {
        OrderTicketFormatter.FoldToAscii("Maria Silva").Should().Be("Maria Silva");
    }

    [Fact]
    public void FoldToAscii_survives_unpaired_surrogates_instead_of_throwing()
    {
        OrderTicketFormatter.FoldToAscii("Ana\uD800Silva").Should().Be("Ana?Silva");
        OrderTicketFormatter.FoldToAscii("\uDC00").Should().Be("?");
    }

    [Fact]
    public void Center_and_Right_fill_only_to_the_left()
    {
        OrderTicketFormatter.Center("ok", 10).Should().Be("    ok");
        OrderTicketFormatter.Right("ok", 10).Should().Be("        ok");
        OrderTicketFormatter.Center("0123456789AB", 10).Should().Be("0123456789AB");
    }

    [Theory]
    [InlineData(null, "")]
    [InlineData(0, "")]
    [InlineData(-100, "")]
    [InlineData(600, "600 g")]
    [InlineData(999, "999 g")]
    [InlineData(1000, "1 kg")]
    [InlineData(1500, "1,5 kg")]
    [InlineData(1250, "1,25 kg")]
    [InlineData(1005, "1,005 kg")]
    [InlineData(50_000_000, "999,999 kg")]
    public void FormatWeight_keeps_the_grams_below_one_kilo_and_uses_comma_above_it(int? grams, string expected)
    {
        OrderTicketFormatter.FormatWeight(grams).Should().Be(expected);
    }

    [Fact]
    public void ComposeItemName_appends_variation_and_weight_as_qualifiers()
    {
        OrderTicketFormatter
            .ComposeItemName(new PrintOrderItem { Name = "X-Burger", VariationName = "Grande" })
            .Should().Be("X-Burger (Grande)");

        OrderTicketFormatter
            .ComposeItemName(new PrintOrderItem { Name = "Picanha", WeightGrams = 600 })
            .Should().Be("Picanha (600 g)");

        OrderTicketFormatter
            .ComposeItemName(new PrintOrderItem
            {
                Name = "X-Burger",
                VariationName = "Grande",
                WeightGrams = 1500,
            })
            .Should().Be("X-Burger (Grande, 1,5 kg)");
    }

    [Fact]
    public void ComposeItemName_keeps_the_bare_name_when_there_is_no_detail()
    {
        OrderTicketFormatter
            .ComposeItemName(new PrintOrderItem { Name = "X-Burger" })
            .Should().Be("X-Burger");

        OrderTicketFormatter
            .ComposeItemName(new PrintOrderItem { Name = "X-Burger", VariationName = "  ", WeightGrams = 0 })
            .Should().Be("X-Burger");
    }

    [Fact]
    public void ComposeItemName_never_renders_qualifiers_for_a_blank_name()
    {
        OrderTicketFormatter
            .ComposeItemName(new PrintOrderItem { Name = " ", VariationName = "Grande" })
            .Should().BeEmpty();
    }

    [Fact]
    public void StoreHeader_prints_the_store_name_and_a_divider_when_enabled()
    {
        var request = FullRequest();
        request.PrintLogo = true;
        request.StoreName = "Pizzaria do Ze";

        var ticket = Render(request);

        ticket.Should().Contain("Pizzaria do Ze");
        // 32 columns on the 58mm profile, and the divider sits right under the name.
        var lines = ticket.Split('\n');
        var nameIndex = Array.FindIndex(lines, line => line.Contains("Pizzaria do Ze"));
        lines[nameIndex].Trim().Should().Be("Pizzaria do Ze");
        lines[nameIndex + 1].Should().Be(new string('-', 32));
    }

    [Fact]
    public void StoreHeader_falls_back_to_the_printer_name_for_a_legacy_payload()
    {
        var request = FullRequest();
        request.PrintLogo = true;
        request.StoreName = null;

        Render(request).Should().Contain("POS-58 Balcao");
    }

    [Fact]
    public void StoreHeader_disappears_when_print_logo_is_off()
    {
        var request = FullRequest();
        request.PrintLogo = false;
        request.StoreName = "Pizzaria do Ze";

        Render(request).Should().NotContain("Pizzaria do Ze");
    }

    [Fact]
    public void Content_toggles_suppress_only_their_own_lines()
    {
        var request = FullRequest();
        request.PrintPhoneNumber = false;
        request.PrintDeliveryDriver = false;
        request.PrintAddress = false;
        request.PrintOrderNotes = false;

        var ticket = Render(request);

        ticket.Should().NotContain("Telefone:");
        ticket.Should().NotContain("Entregador:");
        ticket.Should().NotContain("Endereco:");
        ticket.Should().NotContain("Obs:");
        // Everything else — including the item block — is untouched.
        ticket.Should().Contain("Cliente: Maria");
        ticket.Should().Contain("X-Burger");
        ticket.Should().Contain("TOTAL R$ 40,80");
    }

    [Fact]
    public void Print_item_options_off_keeps_the_item_note()
    {
        var request = FullRequest();
        request.PrintItemOptions = false;

        var ticket = Render(request);

        ticket.Should().NotContain("+ Bacon");
        ticket.Should().Contain("  ! SEM CEBOLA");
    }

    [Fact]
    public void Two_line_price_layout_always_splits_the_item_price()
    {
        var request = FullRequest();
        request.ItemPriceLayout = "two-lines";

        var lines = Render(request).Split('\n');
        var unitIndex = Array.FindIndex(lines, line => line.Contains("1 x R$ 25,00"));
        lines[unitIndex].Should().Be("  1 x R$ 25,00");

        // The total moves to a right-aligned line of its own instead of sharing the unit line.
        lines[unitIndex + 1].Should().Be(new string(' ', 32 - "R$ 25,00".Length) + "R$ 25,00");
        lines.Should().NotContain(line => line.Contains("1 x R$ 25,00 = "));
    }

    [Fact]
    public void Auto_price_layout_keeps_a_short_line_on_one_line()
    {
        var request = FullRequest();
        request.ItemPriceLayout = "auto";

        Render(request).Should().Contain("  1 x R$ 25,00 = R$ 25,00");
    }

    [Fact]
    public void Eight_centimetre_profile_lays_the_ticket_out_over_48_columns()
    {
        var request = FullRequest();

        var ticket = OrderTicketFormatter.FormatOrder(request, Profile(paperWidth: "80mm"));
        var lines = ticket.Split('\n');
        var divider = lines.First(line => line.Length == 48 && line.All(c => c == '-'));

        divider.Should().Be(new string('-', 48));
        lines.Should().Contain(line => line.Length == 48);
        lines.Any(line => line.Length > 48).Should().BeFalse("no line may exceed the 80mm column count");
    }

    [Fact]
    public void Dashboard_paper_width_wins_over_a_58mm_profile()
    {
        var request = FullRequest();
        request.PaperWidth = "80mm";

        // The seller may switch "Papel" to 80mm on a 58mm catalog profile; the profile id stays the
        // same because it is part of the idempotency key and identifies the device.
        var ticket = OrderTicketFormatter.FormatOrder(request, Profile(paperWidth: "58mm"));
        var lines = ticket.Split('\n');

        lines.Should().Contain(new string('-', 48));
        lines.Any(line => line.Length > 48).Should().BeFalse("the dashboard width is authoritative");
    }

    [Fact]
    public void Dashboard_paper_width_of_58_wins_over_an_80mm_profile()
    {
        var request = FullRequest();
        request.PaperWidth = "58mm";

        var ticket = OrderTicketFormatter.FormatOrder(request, Profile(paperWidth: "80mm"));
        var lines = ticket.Split('\n');

        lines.Should().Contain(new string('-', 32));
        lines.Any(line => line.Length > 32).Should().BeFalse("no line may exceed the 58mm column count");
    }

    [Fact]
    public void Falls_back_to_the_profile_when_the_request_has_no_recognized_width()
    {
        var request = FullRequest();
        request.PaperWidth = "40mm";

        var ticket = OrderTicketFormatter.FormatOrder(request, Profile(paperWidth: "80mm"));

        ticket.Split('\n').Should().Contain(new string('-', 48));
    }

    private static string Render(PrintOrderRequest request) =>
        OrderTicketFormatter.FormatOrder(request, Profile());

    private static AgentPrinterDescriptor Profile(string paperWidth = "58mm") => new()
    {
        ProfileId = paperWidth == "80mm" ? "thermal-80" : "pos-58",
        DisplayName = "Teste",
        PaperWidth = paperWidth,
        SupportsAutoCut = paperWidth != "58mm",
    };

    private static PrintOrderRequest FullRequest() => new()
    {
        PrinterName = "POS-58 Balcao",
        PrinterProfile = "pos-58",
        Copies = 1,
        PrintKitchenCopy = true,
        FooterText = "urbeat - obrigado",
        Order = new PrintOrderPayload
        {
            Code = "URB-1",
            CustomerName = "Maria",
            CustomerPhoneNumber = "11999998888",
            DeliveryDriverName = "Ana Motoboy",
            PaymentMethod = 3,
            FulfillmentType = 1,
            AddressSummary = "Rua das Flores, 123",
            Notes = "Sem cebola",
            Items =
            [
                new PrintOrderItem
                {
                    Name = "X-Burger",
                    Quantity = 1,
                    UnitPrice = 25m,
                    OptionNames = ["Bacon"],
                    Notes = "sem cebola",
                },
            ],
            Total = 40.8m,
            CreatedAtUtc = "2026-11-27T12:00:00Z",
        },
    };
}
