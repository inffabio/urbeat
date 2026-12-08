namespace Urbeat.Application.Printing;

/// <summary>Horizontal alignment of a ticket line (<c>ESC a n</c>: 0 left, 1 centre, 2 right).</summary>
public enum TicketAlign
{
    Left = 0,
    Center = 1,
    Right = 2
}

/// <summary>
/// One line of the thermal ticket, mirroring <c>TicketLine</c> in the dashboard's
/// <c>order-ticket.builder.ts</c>. Every renderer — the TypeScript encoder in the app and this
/// server-side one for the Android agent — lays out the same array, so no paper path can drift.
/// </summary>
/// <param name="Text">Already wrapped and truncated to the paper width by the layout.</param>
/// <param name="Align">Printer state, emitted only when it changes.</param>
/// <param name="Bold">ESC/POS <c>ESC E</c>; used for the role header, the highlighted order code and the total.</param>
/// <param name="DoubleSize">ESC/POS <c>GS ! 0x11</c>; only the store name in the logo header.</param>
public sealed record TicketLine(
    string Text,
    TicketAlign Align = TicketAlign.Left,
    bool Bold = false,
    bool DoubleSize = false);

/// <summary>
/// Order data the ticket is built from — the server-side twin of <c>PrintableOrder</c>. Money is
/// <see cref="double"/> on purpose: the dashboard renders from JSON numbers, so only double math
/// produces the same cents, the same line total and therefore the same bytes.
/// </summary>
public sealed class PrintableOrder
{
    public string Code { get; init; } = string.Empty;

    public string? CustomerName { get; init; }

    public string? CustomerPhoneNumber { get; init; }

    public string? DeliveryDriverName { get; init; }

    public int? FulfillmentType { get; init; }

    public int? PaymentMethod { get; init; }

    /// <summary>`"2x X-Burger, 1x Coca"` — printed only when no item has a printable name.</summary>
    public string? ItemsSummary { get; init; }

    public IReadOnlyList<PrintableOrderItem> Items { get; init; } = [];

    public double? Subtotal { get; init; }

    public double? DeliveryFee { get; init; }

    public double Total { get; init; }

    public string? AddressSummary { get; init; }

    public string? Notes { get; init; }
}

/// <summary>One printable item, the twin of <c>PrintableOrderItem</c>.</summary>
public sealed class PrintableOrderItem
{
    public string Name { get; init; } = string.Empty;

    public int Quantity { get; init; }

    /// <summary>Includes choices and additionals; they are never printed as their own price.</summary>
    public double UnitPrice { get; init; }

    /// <summary>Size / fixed-weight qualifier, printed between parentheses after the name.</summary>
    public string? VariationName { get; init; }

    /// <summary>Variable-weight amount in grams; the price is already included in <see cref="UnitPrice"/>.</summary>
    public int? WeightGrams { get; init; }

    public IReadOnlyList<string> OptionNames { get; init; } = [];

    public string? Notes { get; init; }
}

/// <summary>
/// The store's receipt settings, snapshotted onto the job when it is created. A later change to the
/// dashboard must not silently re-render a ticket that was already accepted.
/// </summary>
public sealed class PrintTicketConfig
{
    /// <summary>Server-authoritative store name; the dashboard header falls back to the printer name.</summary>
    public string StoreName { get; init; } = string.Empty;

    public string PrinterName { get; init; } = string.Empty;

    /// <summary><c>58mm</c> (32 columns) or <c>80mm</c> (48 columns).</summary>
    public string PaperWidth { get; init; } = "58mm";

    public int Copies { get; init; } = 1;

    public bool AutoCut { get; init; }

    public bool PrintKitchenCopy { get; init; } = true;

    public bool PrintCounterCopy { get; init; } = true;

    public bool PrintCustomerReceipt { get; init; }

    public bool PrintLogo { get; init; }

    public bool HighlightOrderNumber { get; init; } = true;

    public bool PrintPhoneNumber { get; init; } = true;

    public bool PrintAddress { get; init; } = true;

    public bool PrintOrderNotes { get; init; } = true;

    public bool PrintDeliveryDriver { get; init; } = true;

    public bool PrintItemOptions { get; init; } = true;

    /// <summary><c>auto</c> splits the item price line only when it does not fit.</summary>
    public string ItemPriceLayout { get; init; } = "auto";

    public string FooterText { get; init; } = string.Empty;
}

/// <summary>
/// Where the job must be printed, frozen onto the row at creation. The Android agent receives it in
/// the claim response so a later settings change cannot redirect an acceptance that is already
/// queued to a different printer.
/// </summary>
public sealed record PrintOrderTargetSnapshot(
    string PrinterName,
    string? ConnectionType,
    string? WifiIpAddress,
    int WifiPort,
    string? MacAddress);
