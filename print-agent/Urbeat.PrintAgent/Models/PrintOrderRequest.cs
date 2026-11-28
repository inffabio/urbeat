namespace Urbeat.PrintAgent.Models;

public sealed class PrintOrderRequest
{
    public string OrderId { get; set; } = string.Empty;

    /// <summary>
    /// Stable dashboard-generated idempotency key (order + acceptance + printer/profile). It is
    /// validated and used only as a key; it never contains a command or a file path.
    /// </summary>
    public string OperationKey { get; set; } = string.Empty;

    public string PrinterName { get; set; } = string.Empty;

    public string PrinterProfile { get; set; } = "pos-58";

    /// <summary>
    /// Paper width selected in the dashboard. It is authoritative for the ticket layout whenever it
    /// carries a recognized width ("58mm" or "80mm"): the seller may change "Papel" without changing
    /// the catalog profile, and the profile id is also part of the idempotency key, so it cannot be
    /// re-derived on width change. When omitted or unrecognized the printer profile decides.
    /// </summary>
    public string? PaperWidth { get; set; }

    public bool AutoCut { get; set; }

    /// <summary>
    /// Number of copies of the whole ticket (each copy is printed once per enabled role). The
    /// dashboard clamps it to 5; the agent clamps again so a hand-crafted payload cannot flood the
    /// spooler.
    /// </summary>
    public int Copies { get; set; } = 1;

    public bool PrintKitchenCopy { get; set; }

    public bool PrintCounterCopy { get; set; }

    public bool PrintCustomerReceipt { get; set; }

    /// <summary>
    /// Prints the store name as a header. The RAW spooler carries text only, so the "logo" of the
    /// dashboard is rendered here as the centered store name plus a divider.
    /// </summary>
    public bool PrintLogo { get; set; }

    /// <summary>Store name for the header; falls back to <see cref="PrinterName"/> when absent.</summary>
    public string? StoreName { get; set; }

    /// <summary>Receipt content toggles. They default to true so a legacy payload keeps printing.</summary>
    public bool PrintPhoneNumber { get; set; } = true;

    public bool PrintAddress { get; set; } = true;

    public bool PrintOrderNotes { get; set; } = true;

    public bool PrintDeliveryDriver { get; set; } = true;

    /// <summary>Item options/additionals; the item note is always printed.</summary>
    public bool PrintItemOptions { get; set; } = true;

    /// <summary><c>auto</c> splits the item price in two lines only when it does not fit.</summary>
    public string ItemPriceLayout { get; set; } = "auto";

    public string? FooterText { get; set; }

    public PrintOrderPayload? Order { get; set; } = new();
}

public sealed class PrintOrderPayload
{
    public string Code { get; set; } = string.Empty;

    public string? CustomerName { get; set; }

    public string? CustomerPhoneNumber { get; set; }

    /// <summary>
    /// Motoboy assigned to the order. Optional: payloads without it simply omit the line.
    /// </summary>
    public string? DeliveryDriverName { get; set; }

    /// <summary>
    /// 1 = entrega, 2 = retirada. Nullable because the dashboard omits undefined properties and a
    /// missing value must not print a bogus label.
    /// </summary>
    public int? FulfillmentType { get; set; }

    /// <summary>
    /// 1 = Pix online, 2 = cartão online, 3 = dinheiro, 4 = cartão na entrega, 5 = Pix na
    /// maquininha, 6 = débito, 7 = crédito.
    /// </summary>
    public int? PaymentMethod { get; set; }

    /// <summary>
    /// Pre-formatted item summary used when the dashboard does not send the item list.
    /// </summary>
    public string? ItemsSummary { get; set; }

    public List<PrintOrderItem>? Items { get; set; }

    public decimal Total { get; set; }

    public string CreatedAtUtc { get; set; } = string.Empty;

    public string? AddressSummary { get; set; }

    public string? Notes { get; set; }
}
