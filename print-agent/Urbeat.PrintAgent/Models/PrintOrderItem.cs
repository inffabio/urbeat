namespace Urbeat.PrintAgent.Models;

/// <summary>
/// One line of the order receipt. The dashboard sends the full item list; older payloads omit it
/// and fall back to the textual summary or the legacy label.
/// </summary>
public sealed class PrintOrderItem
{
    public string Name { get; set; } = string.Empty;

    public int Quantity { get; set; }

    public decimal UnitPrice { get; set; }

    /// <summary>
    /// Product identity for size / fixed-weight / legacy modes ("Grande", "500 g"). Optional:
    /// payloads from older dashboards omit it and the ticket keeps the bare item name.
    /// </summary>
    public string? VariationName { get; set; }

    /// <summary>
    /// Only for variable-weight products. The price is already included in <see cref="UnitPrice"/>,
    /// so the weight is printed as identity next to the name, never summed again.
    /// </summary>
    public int? WeightGrams { get; set; }

    /// <summary>
    /// Modifier names already normalized by the dashboard. Option prices are deliberately not
    /// transported: the price already lives in <see cref="UnitPrice"/>.
    /// </summary>
    public List<string>? OptionNames { get; set; }

    /// <summary>
    /// Per-item note, independent from the order-level
    /// <see cref="PrintOrderPayload.Notes"/>.
    /// </summary>
    public string? Notes { get; set; }
}
