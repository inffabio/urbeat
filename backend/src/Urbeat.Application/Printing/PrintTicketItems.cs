using System.Globalization;

namespace Urbeat.Application.Printing;

/// <summary>A detail line under an item; <c>Emphasis</c> renders it bold on paper.</summary>
public sealed record ItemDetailLine(string Text, bool Emphasis);

/// <summary>
/// Item lines of the ticket — the server-side twin of <c>printable-item.mapper.ts</c>. Every cap
/// below is the frontend's cap: the agent must print the same 32/48-column text the dashboard
/// prints, including how it marks what it had to cut.
/// </summary>
public static class PrintTicketItems
{
    private const int MaxItemNameLength = 120;
    private const int MaxVariationLength = 40;
    private const int MaxOptionNameLength = 60;
    private const int MaxOptionLines = 4;
    private const int MaxItemNoteLength = 160;
    private const int MaxNoteLines = 2;
    private const int MaxUnitPrice = 9_999_999;

    /// <summary>
    /// Product identity as the kitchen reads it: name plus the size/weight qualifier in parentheses.
    /// A blank name returns an empty string — the qualifier alone would be an orphan line.
    /// </summary>
    public static string ComposeItemName(PrintableOrderItem item)
    {
        var name = PrintTicketText.Sanitize(item.Name, MaxItemNameLength);
        if (name.Length == 0) return string.Empty;

        var qualifiers = new List<string>();
        var variation = PrintTicketText.Sanitize(item.VariationName, MaxVariationLength);
        if (variation.Length > 0) qualifiers.Add(variation);
        var weight = PrintTicketText.FormatWeight(item.WeightGrams);
        if (!string.IsNullOrEmpty(weight)) qualifiers.Add(weight);

        return qualifiers.Count > 0 ? $"{name} ({string.Join(", ", qualifiers)})" : name;
    }

    /// <summary>Item name over at most two lines, matching the frontend's <c>wrapWords(name, width, 2)</c>.</summary>
    public static IReadOnlyList<string> ItemNameLines(PrintableOrderItem item, int width)
    {
        var name = ComposeItemName(item);
        return name.Length == 0
            ? (IReadOnlyList<string>)Array.Empty<string>()
            : PrintTicketText.WrapWords(name, width, 2);
    }

    /// <summary>
    /// Price line of the item. <c>auto</c> splits it in two only when it does not fit the paper;
    /// <c>two-lines</c> always splits so the total sits alone on the right.
    /// </summary>
    public static IReadOnlyList<string> ItemPriceLines(PrintableOrderItem item, int width, string layout)
    {
        var quantity = Math.Clamp(item.Quantity, 0, 999);
        var unitPrice = Math.Clamp(item.UnitPrice, -MaxUnitPrice, MaxUnitPrice);
        var lineTotal = quantity * unitPrice;

        // Invariant digits: a culture with non-Latin numerals would print a different line.
        var amount = quantity.ToString(CultureInfo.InvariantCulture);
        var detail = $"  {amount} x {PrintTicketText.FormatBrl(unitPrice)} = {PrintTicketText.FormatBrl(lineTotal)}";
        var unit = $"  {amount} x {PrintTicketText.FormatBrl(unitPrice)}";

        if (layout != "two-lines" && detail.Length <= width)
        {
            return [detail];
        }

        var total = PrintTicketText.FormatBrl(lineTotal);
        return [unit, new string(' ', Math.Max(0, width - total.Length)) + total];
    }

    /// <summary>
    /// Options and the per-item note. The options block honours the store toggle; the note is always
    /// printed, in upper case and emphasised, because the kitchen cannot plate a dish without it.
    /// </summary>
    public static IReadOnlyList<ItemDetailLine> BuildItemDetailLines(
        PrintableOrderItem item,
        int width,
        bool includeOptions)
    {
        var lines = new List<ItemDetailLine>();
        const string indent = "  ";
        var optionBudget = Math.Max(8, width - indent.Length - 2);

        var options = includeOptions
            ? item.OptionNames
                .Select(option => PrintTicketText.Sanitize(option, MaxOptionNameLength))
                .Where(option => option.Length > 0)
                .ToList()
            : new List<string>();

        foreach (var option in options.Take(MaxOptionLines))
        {
            lines.Add(new ItemDetailLine(FitWidth($"{indent}+ {Truncate(option, optionBudget)}", width), false));
        }

        if (options.Count > MaxOptionLines)
        {
            lines.Add(new ItemDetailLine(
                FitWidth($"{indent}(+{options.Count - MaxOptionLines} opcoes nao impressas)", width),
                false));
        }

        var note = PrintTicketText.Sanitize(item.Notes, MaxItemNoteLength);
        if (note.Length > 0)
        {
            var prefix = $"{indent}! ";
            // ToUpperInvariant, not the current culture: the ticket must not depend on the server's
            // locale. For the accented Latin-1 letters a Brazilian note contains it matches the
            // dashboard's toUpperCase() exactly.
            var body = PrintTicketText.WrapWords(
                note.ToUpperInvariant(),
                Math.Max(1, width - prefix.Length),
                MaxNoteLines);

            for (var index = 0; index < body.Count; index++)
            {
                var linePrefix = index == 0 ? prefix : new string(' ', prefix.Length);
                lines.Add(new ItemDetailLine(linePrefix + body[index], true));
            }
        }

        return lines;
    }

    private static string Truncate(string value, int budget) => PrintTicketText.TruncateToWidth(value, budget);

    private static string FitWidth(string value, int width) => PrintTicketText.TruncateToWidth(value, width);
}
