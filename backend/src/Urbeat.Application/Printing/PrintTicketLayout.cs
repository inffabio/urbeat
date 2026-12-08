using System.Globalization;
using Urbeat.Domain.Services;

namespace Urbeat.Application.Printing;

/// <summary>
/// The ticket layout, ported line for line from <c>order-ticket.builder.ts</c>. Both renderers derive
/// from the same rules: role header, order code, customer block, items, total, footer.
/// </summary>
public static class PrintTicketLayout
{
    private const int MaxCodeLength = 40;
    private const int MaxNameLength = 60;
    private const int MaxPhoneLength = 25;
    private const int MaxDriverLength = 60;
    // The order snapshot permits 420 characters across address fields plus separators.
    private const int MaxAddressLength = 512;
    private const int MaxAddressLines = 64;
    private const int MaxOrderNotesLength = 300;
    private const int MaxOrderNotesLines = 6;
    private const int MaxSummaryLength = 160;
    private const int MaxSummaryLines = 4;
    private const int MaxFooterLength = 120;
    private const int MaxFooterLines = 3;

    /// <summary>
    /// Upper bound on printed items. A long order must not turn one ticket into metres of paper, but
    /// it is never cut silently: the ticket states how many were left out.
    /// </summary>
    public const int MaxItems = 50;

    /// <summary>Brazilian payment methods, by the number the API stores.</summary>
    private const int PaymentPixOnline = 1;
    private const int PaymentCardOnline = 2;
    private const int PaymentCashOnDelivery = 3;
    private const int PaymentCardOnDelivery = 4;
    private const int PaymentPixOnDelivery = 5;
    private const int PaymentDebitOnDelivery = 6;
    private const int PaymentCreditOnDelivery = 7;

    private const int FulfillmentDelivery = 1;
    private const int FulfillmentPickUp = 2;

    private static readonly TimeZoneInfo SaoPauloTimeZone = SaoPauloCalendar.TimeZone;

    /// <summary>ESC/POS column count: 58mm is the classic POS-58/TM-163 width, 80mm the wide one.</summary>
    public static int ColumnsFor(string? paperWidth) => paperWidth == "80mm" ? 48 : 32;

    /// <summary>Columns left to a line printed with <c>GS ! 0x11</c>, so a header cannot overflow.</summary>
    public static int DoubleSizeBudget(int width) => Math.Max(1, width / 2);

    public static string PaymentLabel(int? method) => method switch
    {
        PaymentPixOnline => "Pix online",
        PaymentCardOnline => "Cartao online",
        PaymentCashOnDelivery => "Dinheiro",
        PaymentCardOnDelivery => "Cartao na entrega",
        PaymentPixOnDelivery => "Pix na maquininha",
        PaymentDebitOnDelivery => "Debito",
        PaymentCreditOnDelivery => "Credito",
        _ => "-"
    };

    public static string FulfillmentLabel(int? type) => type switch
    {
        FulfillmentDelivery => "Entrega",
        FulfillmentPickUp => "Retirada",
        _ => string.Empty
    };

    /// <summary>
    /// Role header of each copy. No toggles means "print once, without a header": a ticket nobody
    /// asked for still has to leave the printer.
    /// </summary>
    public static IReadOnlyList<string> TicketRoles(PrintTicketConfig config)
    {
        var roles = new List<string>();
        if (config.PrintKitchenCopy) roles.Add("*** COZINHA ***");
        if (config.PrintCounterCopy) roles.Add("*** BALCAO ***");
        if (config.PrintCustomerReceipt) roles.Add("*** CLIENTE ***");
        return roles.Count > 0 ? roles : new List<string> { string.Empty };
    }

    /// <summary>
    /// Full order ticket. <paramref name="copy"/> is zero-based; "Via x de y" only appears when the
    /// store asked for more than one copy.
    /// </summary>
    public static IReadOnlyList<TicketLine> BuildOrderTicketLines(
        PrintableOrder order,
        PrintTicketConfig config,
        string role,
        int copy = 0)
    {
        var width = ColumnsFor(config.PaperWidth);
        var lines = new List<TicketLine>();

        AppendStoreHeader(lines, config, width);

        if (role.Length > 0)
        {
            lines.Add(new TicketLine(role, TicketAlign.Center, Bold: true));
        }

        var code = PrintTicketText.Sanitize(order.Code, MaxCodeLength);
        lines.Add(new TicketLine("PEDIDO", TicketAlign.Center));
        var identifier = $"# {(code.Length > 0 ? code : "-")}";
        for (var offset = 0; offset < identifier.Length; offset += width)
        {
            lines.Add(new TicketLine(
                identifier.Substring(offset, Math.Min(width, identifier.Length - offset)),
                TicketAlign.Center,
                Bold: config.HighlightOrderNumber));
        }

        var customerName = PrintTicketText.Sanitize(order.CustomerName, MaxNameLength);
        lines.Add(new TicketLine(
            PrintTicketText.TruncateToWidth(
                $"Cliente: {(customerName.Length > 0 ? customerName : "Cliente")}",
                width)));

        var phone = PrintTicketText.Sanitize(order.CustomerPhoneNumber, MaxPhoneLength);
        if (config.PrintPhoneNumber && phone.Length > 0)
        {
            lines.Add(new TicketLine(PrintTicketText.TruncateToWidth($"Telefone: {phone}", width)));
        }

        var driver = PrintTicketText.Sanitize(order.DeliveryDriverName, MaxDriverLength);
        if (config.PrintDeliveryDriver && driver.Length > 0)
        {
            lines.Add(new TicketLine(PrintTicketText.TruncateToWidth($"Entregador: {driver}", width)));
        }

        if (order.PaymentMethod is not null)
        {
            lines.Add(new TicketLine(
                PrintTicketText.TruncateToWidth($"Pagamento: {PaymentLabel(order.PaymentMethod)}", width)));
        }

        var fulfillment = FulfillmentLabel(order.FulfillmentType);
        if (fulfillment.Length > 0)
        {
            lines.Add(new TicketLine(PrintTicketText.TruncateToWidth($"Tipo: {fulfillment}", width)));
        }

        // Prefix included in the wrapped string, so the address breaks on the same words on both
        // renderers.
        var address = PrintTicketText.Sanitize(order.AddressSummary, MaxAddressLength);
        if (config.PrintAddress && address.Length > 0)
        {
            foreach (var line in PrintTicketText.WrapWords($"Endereco: {address}", width, MaxAddressLines))
            {
                lines.Add(new TicketLine(line));
            }
        }

        var notes = PrintTicketText.Sanitize(order.Notes, MaxOrderNotesLength);
        if (config.PrintOrderNotes && notes.Length > 0)
        {
            foreach (var line in PrintTicketText.WrapWords($"Obs: {notes}", width, MaxOrderNotesLines))
            {
                lines.Add(new TicketLine(line));
            }
        }

        lines.Add(new TicketLine(string.Empty));
        lines.Add(new TicketLine(new string('-', width)));
        AppendItemLines(lines, order, config, width);
        lines.Add(new TicketLine(new string('-', width)));
        if (order.Subtotal is { } subtotal)
            lines.Add(new TicketLine($"Subtotal {PrintTicketText.FormatBrl(subtotal)}", TicketAlign.Right));
        if (order.FulfillmentType == FulfillmentDelivery && order.DeliveryFee is { } deliveryFee)
            lines.Add(new TicketLine($"Entrega {PrintTicketText.FormatBrl(deliveryFee)}", TicketAlign.Right));
        lines.Add(new TicketLine($"TOTAL {PrintTicketText.FormatBrl(order.Total)}", TicketAlign.Right, Bold: true));
        lines.Add(new TicketLine(new string('-', width)));

        var footer = PrintTicketText.Sanitize(config.FooterText, MaxFooterLength);
        if (footer.Length > 0)
        {
            foreach (var line in PrintTicketText.WrapWords(footer, width, MaxFooterLines))
            {
                lines.Add(new TicketLine(line, TicketAlign.Center));
            }
        }

        if (config.Copies > 1)
        {
            lines.Add(new TicketLine($"Via {copy + 1} de {config.Copies}", TicketAlign.Center));
        }

        return lines;
    }

    /// <summary>
    /// Test page the agent prints after pairing — it is the only way to prove the phone can reach
    /// the printer before the first real order. Mirrors the dashboard's ticket, including the device
    /// line, so the seller can tell which printer a stack of tests came from.
    /// </summary>
    public static IReadOnlyList<TicketLine> BuildTestTicketLines(
        PrintTicketConfig config,
        string targetLabel,
        DateTimeOffset now,
        int copy = 0)
    {
        var width = ColumnsFor(config.PaperWidth);
        var lines = new List<TicketLine>();

        AppendStoreHeader(lines, config, width);

        lines.Add(new TicketLine("urbeat - TESTE", TicketAlign.Center, Bold: true));
        lines.Add(new TicketLine("Impressora configurada!"));

        var printerName = PrintTicketText.Sanitize(config.PrinterName, MaxNameLength);
        if (printerName.Length > 0)
        {
            lines.Add(new TicketLine(PrintTicketText.TruncateToWidth(printerName, width)));
        }

        var target = PrintTicketText.Sanitize(targetLabel, 120);
        if (target.Length > 0)
        {
            lines.Add(new TicketLine(PrintTicketText.TruncateToWidth(target, width)));
        }

        lines.Add(new TicketLine(FormatSaoPauloDateTime(now)));

        if (config.Copies > 1)
        {
            lines.Add(new TicketLine($"Via {copy + 1} de {config.Copies}", TicketAlign.Center));
        }

        var footer = PrintTicketText.Sanitize(config.FooterText, MaxFooterLength);
        if (footer.Length > 0)
        {
            foreach (var line in PrintTicketText.WrapWords(footer, width, MaxFooterLines))
            {
                lines.Add(new TicketLine(line, TicketAlign.Center));
            }
        }

        return lines;
    }

    /// <summary>
    /// São Paulo wall clock as the dashboard shows it (<c>toLocaleString('pt-BR')</c>). Explicit
    /// pattern instead of a culture format: the same ticket must not depend on the host's ICU data.
    /// </summary>
    public static string FormatSaoPauloDateTime(DateTimeOffset value)
    {
        var local = TimeZoneInfo.ConvertTime(value, SaoPauloTimeZone);
        return local.ToString("dd/MM/yyyy, HH:mm:ss", CultureInfo.InvariantCulture);
    }

    private static void AppendStoreHeader(List<TicketLine> lines, PrintTicketConfig config, int width)
    {
        // Store name when filled in, otherwise the printer name older configurations already used.
        var storeHeader = PrintTicketText.Sanitize(config.StoreName, MaxNameLength);
        if (storeHeader.Length == 0) storeHeader = PrintTicketText.Sanitize(config.PrinterName, MaxNameLength);

        if (!config.PrintLogo || storeHeader.Length == 0) return;

        lines.Add(new TicketLine(
            PrintTicketText.TruncateToWidth(storeHeader, DoubleSizeBudget(width)),
            TicketAlign.Center,
            DoubleSize: true));
        lines.Add(new TicketLine(new string('-', width)));
    }

    private static void AppendItemLines(
        List<TicketLine> lines,
        PrintableOrder order,
        PrintTicketConfig config,
        int width)
    {
        // An item whose sanitized name is empty has nothing to print; it must not leave an orphan
        // price line behind.
        var printable = order.Items
            .Where(item => PrintTicketItems.ItemNameLines(item, width).Count > 0)
            .ToList();

        if (printable.Count == 0)
        {
            var summary = PrintTicketText.Sanitize(order.ItemsSummary, MaxSummaryLength);
            if (summary.Length > 0)
            {
                foreach (var line in PrintTicketText.WrapWords(summary, width, MaxSummaryLines))
                {
                    lines.Add(new TicketLine(line));
                }
            }

            return;
        }

        foreach (var item in printable.Take(MaxItems))
        {
            foreach (var nameLine in PrintTicketItems.ItemNameLines(item, width))
            {
                lines.Add(new TicketLine(nameLine));
            }

            foreach (var detail in PrintTicketItems.BuildItemDetailLines(item, width, config.PrintItemOptions))
            {
                lines.Add(new TicketLine(detail.Text, Bold: detail.Emphasis));
            }

            foreach (var priceLine in PrintTicketItems.ItemPriceLines(item, width, config.ItemPriceLayout))
            {
                lines.Add(new TicketLine(priceLine));
            }
        }

        // Never drop content silently: whoever reads the ticket must know it is incomplete.
        var skipped = printable.Count - MaxItems;
        if (skipped > 0)
        {
            foreach (var line in PrintTicketText.WrapWords($"... (+{skipped} itens nao impressos)", width, 2))
            {
                lines.Add(new TicketLine(line));
            }
        }
    }
}
