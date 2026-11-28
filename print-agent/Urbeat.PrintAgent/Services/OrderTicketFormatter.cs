using System.Globalization;
using System.Text;
using Urbeat.PrintAgent.Models;

namespace Urbeat.PrintAgent.Services;

/// <summary>
/// Renders the receipt as plain text for the RAW spooler pipeline. The layout mirrors the
/// dashboard ESC/POS adapters: role headers (COZINHA/BALCAO/CLIENTE), customer and payment lines,
/// item lines, right-aligned total, footer and "Via x de y".
/// <para>
/// One document is produced per (copy, role) pair and all of them are concatenated into a single
/// text payload. The job keeps a single operation key and a single status, so the ambiguous
/// policy ("sent, outcome unknown, never auto-resend") still describes exactly one spooler call.
/// </para>
/// </summary>
internal static class OrderTicketFormatter
{
    internal const int MaxCopies = 5;
    internal const int MaxItems = 50;

    private const int DividerWidth58 = 32;
    private const int DividerWidth80 = 48;
    private const int MaxCodeLength = 40;
    private const int MaxNameLength = 60;
    private const int MaxPhoneLength = 25;
    private const int MaxDriverLength = 60;
    private const int MaxItemNameLength = 120;
    private const int MaxVariationLength = 40;
    private const int MaxOptionNameLength = 60;
    private const int MaxItemNoteLength = 160;
    private const int MaxWeightGrams = 999_999;
    private const int MaxOptionLines = 4;
    private const int MaxSummaryLength = 160;
    private const int MaxAddressLength = 160;
    private const int MaxNotesLength = 300;
    private const int MaxFooterLength = 120;
    private const int MaxTestMessageLength = 300;
    private const decimal MaxUnitPrice = 9_999_999m;
    private const int MaxQuantity = 999;

    public static string FormatOrder(PrintOrderRequest request, AgentPrinterDescriptor profile)
    {
        var width = WidthFor(request.PaperWidth, profile);
        var copies = NormalizeCopies(request.Copies);
        var roles = BuildRoles(request);
        var documents = new List<string>(copies * roles.Count);

        for (var copy = 0; copy < copies; copy++)
        {
            foreach (var role in roles)
            {
                documents.Add(RenderDocument(request, role, copy, copies, width));
            }
        }

        return string.Join("\n\n\n", documents) + "\n\n\n";
    }

    public static string FormatTest(PrintTestRequest request, AgentPrinterDescriptor profile)
    {
        var width = WidthFor(request.PaperWidth, profile);
        var copies = NormalizeCopies(request.Copies);
        var message = SanitizeLine(request.Message, MaxTestMessageLength);
        var documents = new List<string>(copies);

        for (var copy = 0; copy < copies; copy++)
        {
            var lines = new List<string>
            {
                "URBEAT TESTE",
                Truncate($"PERFIL {SanitizeLine(profile.ProfileId, MaxCodeLength)}", width)
            };

            lines.AddRange(Wrap(message, width, 4));
            AppendTrailer(lines, request.FooterText, copy, copies, width);

            documents.Add(string.Join("\n", lines));
        }

        return string.Join("\n\n\n", documents) + "\n\n\n";
    }

    private static string RenderDocument(
        PrintOrderRequest request,
        string role,
        int copy,
        int copies,
        int width)
    {
        var order = request.Order ?? new PrintOrderPayload();
        var lines = new List<string>();

        var (items, skippedItems) = ResolveItems(order);
        var summary = SanitizeLine(order.ItemsSummary, MaxSummaryLength);
        var hasTicket = items.Count > 0 || summary.Length > 0;

        // The store header sits above everything, like the dashboard ESC/POS header; the legacy
        // label path stays a bare four-line receipt.
        if (hasTicket)
        {
            AppendStoreHeader(lines, request, width);
        }

        if (role.Length > 0)
        {
            lines.Add(Center(role, width));
            lines.Add(string.Empty);
        }

        if (hasTicket)
        {
            AppendTicket(lines, request, order, items, skippedItems, summary, copy, copies, width);
        }
        else
        {
            AppendLegacyTicket(lines, request, order, copy, copies, width);
        }

        return string.Join("\n", lines);
    }

    /// <summary>
    /// Centered store name plus divider when the seller enabled the header. The RAW spooler only
    /// carries text, so the dashboard "logo" is the store name; a payload without a store name
    /// falls back to the printer name, which is what earlier dashboards rendered.
    /// </summary>
    private static void AppendStoreHeader(List<string> lines, PrintOrderRequest request, int width)
    {
        if (!request.PrintLogo) return;

        var name = SanitizeLine(request.StoreName, MaxNameLength);
        if (name.Length == 0) name = SanitizeLine(request.PrinterName, MaxNameLength);
        if (name.Length == 0) return;

        lines.Add(Center(Truncate(name, width), width));
        lines.Add(Divider(width));
    }

    private static void AppendTicket(
        List<string> lines,
        PrintOrderRequest request,
        PrintOrderPayload order,
        IReadOnlyList<PrintOrderItem> items,
        int skippedItems,
        string summary,
        int copy,
        int copies,
        int width)
    {
        var code = SanitizeLine(order.Code, MaxCodeLength);
        lines.Add(Center(Truncate($"PEDIDO #{(code.Length > 0 ? code : "-")}", width), width));

        var customerName = SanitizeLine(order.CustomerName, MaxNameLength);
        lines.Add(Truncate($"Cliente: {(customerName.Length > 0 ? customerName : "Cliente")}", width));

        var phone = SanitizeLine(order.CustomerPhoneNumber, MaxPhoneLength);
        if (request.PrintPhoneNumber && phone.Length > 0)
        {
            lines.Add(Truncate($"Telefone: {phone}", width));
        }

        var driver = SanitizeLine(order.DeliveryDriverName, MaxDriverLength);
        if (request.PrintDeliveryDriver && driver.Length > 0)
        {
            lines.Add(Truncate($"Entregador: {driver}", width));
        }

        if (order.PaymentMethod.HasValue)
        {
            lines.Add(Truncate($"Pagamento: {PaymentLabel(order.PaymentMethod.Value)}", width));
        }

        var fulfillment = FulfillmentLabel(order.FulfillmentType);
        if (fulfillment is not null)
        {
            lines.Add(Truncate($"Tipo: {fulfillment}", width));
        }

        var address = SanitizeLine(order.AddressSummary, MaxAddressLength);
        if (request.PrintAddress && address.Length > 0)
        {
            lines.AddRange(Wrap($"Endereco: {address}", width, 3));
        }

        var notes = SanitizeLine(order.Notes, MaxNotesLength);
        if (request.PrintOrderNotes && notes.Length > 0)
        {
            lines.AddRange(Wrap($"Obs: {notes}", width, 6));
        }

        lines.Add(Divider(width));

        if (items.Count > 0)
        {
            AppendItems(lines, request, items, skippedItems, width);
        }
        else
        {
            lines.AddRange(Wrap(summary, width, 4));
        }

        lines.Add(Divider(width));
        lines.Add(Right($"TOTAL {FormatBrl(order.Total)}", width));
        lines.Add(Divider(width));

        AppendTrailer(lines, request.FooterText, copy, copies, width);
    }

    /// <summary>
    /// Payload without items and without a summary keeps the exact pre-existing four-line label,
    /// so an older dashboard keeps printing something useful after the agent updates.
    /// </summary>
    private static void AppendLegacyTicket(
        List<string> lines,
        PrintOrderRequest request,
        PrintOrderPayload order,
        int copy,
        int copies,
        int width)
    {
        var code = SanitizeLine(order.Code, MaxCodeLength);
        lines.Add(Truncate($"PEDIDO {code}".TrimEnd(), width));

        var driver = SanitizeLine(order.DeliveryDriverName, MaxDriverLength);
        if (request.PrintDeliveryDriver && driver.Length > 0)
        {
            lines.Add(Truncate($"ENTREGADOR {driver}", width));
        }

        lines.Add($"TOTAL {order.Total.ToString("0.00", CultureInfo.InvariantCulture)}");
        lines.Add($"UTC {SanitizeLine(order.CreatedAtUtc, MaxCodeLength)}");

        AppendTrailer(lines, request.FooterText, copy, copies, width);
    }

    private static void AppendItems(
        List<string> lines,
        PrintOrderRequest request,
        IReadOnlyList<PrintOrderItem> items,
        int skippedItems,
        int width)
    {
        var twoLinePrice = IsTwoLinePriceLayout(request.ItemPriceLayout);

        foreach (var item in items)
        {
            var name = ComposeItemName(item);
            if (name.Length == 0) continue;

            lines.AddRange(Wrap(name, width, 2));
            AppendItemDetails(lines, item, request.PrintItemOptions, width);

            var quantity = Math.Clamp(item.Quantity, 0, MaxQuantity);
            var unitPrice = Math.Clamp(item.UnitPrice, -MaxUnitPrice, MaxUnitPrice);
            var lineTotal = quantity * unitPrice;
            var unit = $"  {quantity} x {FormatBrl(unitPrice)}";
            var detail = $"{unit} = {FormatBrl(lineTotal)}";

            // `auto` only splits when the amount does not fit the paper; `two-lines` always does,
            // which is what a seller chooses when they want the total isolated on the right.
            if (!twoLinePrice && detail.Length <= width)
            {
                lines.Add(detail);
            }
            else
            {
                lines.Add(unit);
                lines.Add(Right(FormatBrl(lineTotal), width));
            }
        }

        // Never drop content silently: whoever reads the ticket must know it is incomplete.
        if (skippedItems > 0)
        {
            lines.AddRange(Wrap($"... (+{skippedItems} itens nao impressos)", width, 2));
        }
    }

    /// <summary>
    /// Option lines and the per-item note, printed under the item name and above the price so the
    /// kitchen reads "X-Burger (Grande) / + Bacon / ! SEM CEBOLA" as one block.
    /// <para>
    /// Cap 4 option lines: the remainder is announced, never dropped silently. The note is folded
    /// to uppercase — the only emphasis plain text has — and wrapped over two lines.
    /// </para>
    /// </summary>
    private static void AppendItemDetails(
        List<string> lines,
        PrintOrderItem item,
        bool includeOptions,
        int width)
    {
        if (includeOptions && item.OptionNames is { Count: > 0 })
        {
            var options = item.OptionNames
                .Select(option => SanitizeLine(option, MaxOptionNameLength))
                .Where(option => option.Length > 0)
                .ToList();

            foreach (var option in options.Take(MaxOptionLines))
            {
                lines.Add(Truncate($"  + {option}", width));
            }

            if (options.Count > MaxOptionLines)
            {
                lines.Add(Truncate(
                    $"  (+{options.Count - MaxOptionLines} opcoes nao impressas)",
                    width));
            }
        }

        var note = SanitizeLine(item.Notes, MaxItemNoteLength);
        if (note.Length == 0) return;

        var prefix = "  ! ";
        var body = Wrap(note.ToUpperInvariant(), Math.Max(1, width - prefix.Length), 2);
        for (var index = 0; index < body.Count; index++)
        {
            var linePrefix = index == 0 ? prefix : new string(' ', prefix.Length);
            lines.Add(linePrefix + body[index]);
        }
    }

    /// <summary>
    /// "X-Burger (Grande, 600 g)" — the qualifiers carry the product identity, not the price: the
    /// weight is already included in <see cref="PrintOrderItem.UnitPrice"/>.
    /// </summary>
    internal static string ComposeItemName(PrintOrderItem item)
    {
        var name = SanitizeLine(item.Name, MaxItemNameLength);
        if (name.Length == 0) return string.Empty;

        var qualifiers = new List<string>(2);
        var variation = SanitizeLine(item.VariationName, MaxVariationLength);
        if (variation.Length > 0) qualifiers.Add(variation);

        var weight = FormatWeight(item.WeightGrams);
        if (weight.Length > 0) qualifiers.Add(weight);

        return qualifiers.Count == 0 ? name : $"{name} ({string.Join(", ", qualifiers)})";
    }

    /// <summary>
    /// "600 g" below one kilo, "1 kg" / "1,5 kg" above it (comma decimal, no trailing zeros).
    /// </summary>
    internal static string FormatWeight(int? grams)
    {
        if (grams is null || grams <= 0) return string.Empty;

        var safeGrams = Math.Min(grams.Value, MaxWeightGrams);
        if (safeGrams < 1000) return $"{safeGrams} g";

        var kilograms = (safeGrams / 1000m).ToString("0.###", CultureInfo.InvariantCulture);
        return $"{kilograms.Replace('.', ',')} kg";
    }

    private static void AppendTrailer(
        List<string> lines,
        string? footerText,
        int copy,
        int copies,
        int width)
    {
        var footer = SanitizeLine(footerText, MaxFooterLength);
        if (footer.Length > 0)
        {
            foreach (var line in Wrap(footer, width, 3))
            {
                lines.Add(Center(line, width));
            }
        }

        if (copies > 1)
        {
            lines.Add(Center($"Via {copy + 1} de {copies}", width));
        }
    }

    private static (IReadOnlyList<PrintOrderItem> Items, int Skipped) ResolveItems(PrintOrderPayload order)
    {
        if (order.Items is null) return (Array.Empty<PrintOrderItem>(), 0);

        var valid = order.Items
            .Where(item => item is not null && !string.IsNullOrWhiteSpace(item.Name))
            .ToList();
        var kept = valid.Take(MaxItems).ToList();
        return (kept, valid.Count - kept.Count);
    }

    private static IReadOnlyList<string> BuildRoles(PrintOrderRequest request)
    {
        var roles = new List<string>(3);
        if (request.PrintKitchenCopy) roles.Add("*** COZINHA ***");
        if (request.PrintCounterCopy) roles.Add("*** BALCAO ***");
        if (request.PrintCustomerReceipt) roles.Add("*** CLIENTE ***");
        return roles.Count > 0 ? roles : new[] { string.Empty };
    }

    private static string? FulfillmentLabel(int? fulfillmentType) => fulfillmentType switch
    {
        1 => "Entrega",
        2 => "Retirada",
        _ => null
    };

    private static string PaymentLabel(int paymentMethod) => paymentMethod switch
    {
        1 => "Pix online",
        2 => "Cartao online",
        3 => "Dinheiro",
        4 => "Cartao na entrega",
        5 => "Pix na maquininha",
        6 => "Debito",
        7 => "Credito",
        _ => "-"
    };

    /// <summary>
    /// Paper width chosen in the dashboard wins over the profile width. The profile id identifies the
    /// device (and feeds the idempotency key), so it cannot follow a paper change: a store that picked
    /// a 58mm catalog profile and then switched "Papel" to 80mm sends the 58mm profile with an 80mm
    /// width, and the layout has to follow the width the seller sees in the dashboard.
    /// </summary>
    private static int WidthFor(string? requestedPaperWidth, AgentPrinterDescriptor profile) =>
        ColumnsFor(EffectivePaperWidth(requestedPaperWidth, profile));

    /// <summary>
    /// Normalized width the ticket is laid out for. Used for the job result so the reported width
    /// matches the columns actually printed.
    /// </summary>
    internal static string EffectivePaperWidth(string? requestedPaperWidth, AgentPrinterDescriptor profile) =>
        IsKnownPaperWidth(requestedPaperWidth)
            ? NormalizeWidth(requestedPaperWidth!)
            : NormalizeWidth(profile.PaperWidth);

    private static bool IsKnownPaperWidth(string? paperWidth)
    {
        var normalized = paperWidth?.Trim();
        return string.Equals(normalized, "80mm", StringComparison.OrdinalIgnoreCase)
            || string.Equals(normalized, "58mm", StringComparison.OrdinalIgnoreCase);
    }

    private static string NormalizeWidth(string? paperWidth) =>
        string.Equals(paperWidth?.Trim(), "80mm", StringComparison.OrdinalIgnoreCase) ? "80mm" : "58mm";

    private static int ColumnsFor(string paperWidth) =>
        string.Equals(paperWidth, "80mm", StringComparison.OrdinalIgnoreCase)
            ? DividerWidth80
            : DividerWidth58;

    private static int NormalizeCopies(int copies) => Math.Clamp(copies, 1, MaxCopies);

    internal static bool IsTwoLinePriceLayout(string? layout) =>
        string.Equals(layout?.Trim(), "two-lines", StringComparison.OrdinalIgnoreCase);

    private static string Divider(int width) => new('-', width);

    internal static List<string> Wrap(string? value, int width, int maxLines)
    {
        var lines = new List<string>();
        if (string.IsNullOrWhiteSpace(value) || width <= 0) return lines;

        var current = new StringBuilder(width);
        foreach (var word in value.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            foreach (var piece in SplitLongWord(word, width))
            {
                if (current.Length == 0)
                {
                    current.Append(piece);
                }
                else if (current.Length + 1 + piece.Length <= width)
                {
                    current.Append(' ').Append(piece);
                }
                else
                {
                    lines.Add(current.ToString());
                    current.Clear();
                    current.Append(piece);
                }
            }
        }

        if (current.Length > 0)
        {
            lines.Add(current.ToString());
        }

        if (maxLines > 0 && lines.Count > maxLines)
        {
            lines.RemoveRange(maxLines, lines.Count - maxLines);
            lines[^1] = TruncateWithEllipsis(lines[^1], width);
        }

        return lines;
    }

    private static IEnumerable<string> SplitLongWord(string word, int width)
    {
        if (word.Length <= width)
        {
            yield return word;
            yield break;
        }

        for (var index = 0; index < word.Length; index += width)
        {
            yield return word.Substring(index, Math.Min(width, word.Length - index));
        }
    }

    internal static string Center(string value, int width)
    {
        if (value.Length >= width) return value;
        return new string(' ', (width - value.Length) / 2) + value;
    }

    internal static string Right(string value, int width)
    {
        if (value.Length >= width) return value;
        return new string(' ', width - value.Length) + value;
    }

    private static string Truncate(string value, int width)
    {
        if (value.Length <= width) return value;
        return width <= 3 ? value[..width] : value[..(width - 3)] + "...";
    }

    /// <summary>
    /// Marks dropped content instead of silently shortening it: whoever reads the ticket must know
    /// that the address, the notes or the item name were cut.
    /// </summary>
    private static string TruncateWithEllipsis(string value, int width)
    {
        if (width <= 3) return new string('.', width);

        var trimmed = value.TrimEnd();
        return trimmed.Length + 3 <= width
            ? trimmed + "..."
            : trimmed[..(width - 3)] + "...";
    }

    /// <summary>
    /// Folds text to printable ASCII so the RAW spooler never receives multi-byte sequences that
    /// a printer code page would render as mojibake. Accents lose the diacritic ("Endereco");
    /// whitespace (including U+00A0 from spreadsheets) becomes a regular space.
    /// </summary>
    internal static string FoldToAscii(string value)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;

        var normalized = RemoveUnpairedSurrogates(value).Normalize(NormalizationForm.FormD);
        var builder = new StringBuilder(normalized.Length);
        foreach (var character in normalized)
        {
            var category = CharUnicodeInfo.GetUnicodeCategory(character);
            if (category == UnicodeCategory.NonSpacingMark) continue;
            if (category == UnicodeCategory.Format) continue;

            if (char.IsWhiteSpace(character))
            {
                builder.Append(' ');
                continue;
            }

            // Remaining control characters are dropped, never rendered: an ESC or a NUL must not
            // reach the spooler, not even as visible noise.
            if (category == UnicodeCategory.Control) continue;

            builder.Append(character is >= ' ' and <= '~' ? character : '?');
        }

        return builder.ToString();
    }

    /// <summary>
    /// <see cref="string.Normalize(NormalizationForm)"/> throws on an unpaired surrogate, and the
    /// request body is attacker-controlled. Replace them so a forged payload cannot turn
    /// /print/order into a 500.
    /// </summary>
    private static string RemoveUnpairedSurrogates(string value)
    {
        var builder = new StringBuilder(value.Length);
        for (var index = 0; index < value.Length; index++)
        {
            var character = value[index];
            if (char.IsHighSurrogate(character))
            {
                if (index + 1 < value.Length && char.IsLowSurrogate(value[index + 1]))
                {
                    builder.Append(character).Append(value[++index]);
                }
                else
                {
                    builder.Append('?');
                }

                continue;
            }

            builder.Append(char.IsLowSurrogate(character) ? '?' : character);
        }

        return builder.ToString();
    }

    /// <summary>
    /// Line-safe text: ASCII only, whitespace collapsed, other control characters dropped, length
    /// capped. Free-form customer input must never inject a newline or an ESC sequence into the
    /// RAW spooler payload.
    /// </summary>
    private static string SanitizeLine(string? value, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(value)) return string.Empty;

        var folded = FoldToAscii(value);
        var builder = new StringBuilder(Math.Min(folded.Length, maxLength));
        var pendingSpace = false;

        foreach (var character in folded)
        {
            if (char.IsWhiteSpace(character))
            {
                pendingSpace = builder.Length > 0;
                continue;
            }

            if (char.IsControl(character)) continue;

            // Reserve room for both the pending space and the character so the cap is never
            // exceeded by one.
            if (pendingSpace)
            {
                if (builder.Length + 1 >= maxLength) break;
                builder.Append(' ');
                pendingSpace = false;
            }

            builder.Append(character);
            if (builder.Length >= maxLength) break;
        }

        return builder.ToString().Trim();
    }

    /// <summary>
    /// Deterministic "R$ 1.234,50" formatting. Never uses a culture-aware currency format: the
    /// pt-BR pattern inserts a non-breaking space, which would break column counting.
    /// </summary>
    internal static string FormatBrl(decimal value)
    {
        // Ceiling far above any realistic line total (unit price cap x quantity cap), so a
        // clamped value never silently misstates a real amount.
        var safeValue = Math.Clamp(value, -999_999_999_999m, 999_999_999_999m);
        var negative = safeValue < 0;
        var centsTotal = (long)decimal.Round(Math.Abs(safeValue) * 100m, 0, MidpointRounding.AwayFromZero);
        var whole = centsTotal / 100;
        var cents = centsTotal % 100;

        var digits = whole.ToString(CultureInfo.InvariantCulture);
        var grouped = new StringBuilder(digits.Length + (digits.Length / 3));
        for (var index = 0; index < digits.Length; index++)
        {
            if (index > 0 && (digits.Length - index) % 3 == 0) grouped.Append('.');
            grouped.Append(digits[index]);
        }

        var centsText = cents.ToString("00", CultureInfo.InvariantCulture);
        return $"{(negative ? "-" : string.Empty)}R$ {grouped},{centsText}";
    }
}
