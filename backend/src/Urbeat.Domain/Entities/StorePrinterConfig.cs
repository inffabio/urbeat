namespace Urbeat.Domain.Entities;

public sealed class StorePrinterConfig : BaseEntity
{
    public Guid StoreId { get; set; }

    public Guid PrinterPresetId { get; set; }

    public string PrinterName { get; set; } = string.Empty;

    /// <summary>
    /// How the device reaches the printer (`android-bluetooth`, `wifi`, `local-agent`, `browser-print`,
    /// `mock`). Null on rows saved before the seller could pick a transport: the client then falls back
    /// to the preset's connection type, so the ticket keeps printing exactly as it did.
    /// </summary>
    public string? ConnectionType { get; set; }

    /// <summary>
    /// Who consumes the print job created on order acceptance: <c>browser</c> (default, the dashboard
    /// prints) or <c>server-agent</c> (the paired Android device claims and prints it). Fixed onto the
    /// job when it is created, so both paths can never print the same acceptance.
    /// </summary>
    public string DeliveryMode { get; set; } = "browser";

    /// <summary>Bluetooth MAC. Wi-Fi printers use <see cref="WifiIpAddress"/> instead.</summary>
    public string? MacAddress { get; set; }

    /// <summary>IPv4 address of the ESC/POS printer on the store LAN; null when not using Wi-Fi.</summary>
    public string? WifiIpAddress { get; set; }

    /// <summary>TCP port of the ESC/POS printer; 9100 is the vendor default.</summary>
    public int WifiPort { get; set; } = 9100;

    public int Copies { get; set; } = 1;

    public bool AutoPrint { get; set; }

    public bool AutoCut { get; set; }

    public bool PrintKitchenCopy { get; set; } = true;

    public bool PrintCounterCopy { get; set; } = true;

    public bool PrintCustomerReceipt { get; set; }

    public bool PrintLogo { get; set; }

    public bool HighlightOrderNumber { get; set; } = true;

    public bool PrintPhoneNumber { get; set; } = true;

    public bool PrintAddress { get; set; } = true;

    public bool PrintOrderNotes { get; set; } = true;

    public bool PrintDeliveryDriver { get; set; } = true;

    /// <summary>Item options/additionals; the item note is always printed.</summary>
    public bool PrintItemOptions { get; set; } = true;

    /// <summary><c>auto</c> breaks the item price into two lines only when it does not fit.</summary>
    public string ItemPriceLayout { get; set; } = "auto";

    /// <summary>Paper width the ticket is laid out for: <c>58mm</c> (32 columns) or <c>80mm</c> (48).</summary>
    public string PaperWidth { get; set; } = "58mm";

    /// <summary>Frontend catalog id of the chosen printer, when the preset is not a catalog entry.</summary>
    public string? PrinterCatalogId { get; set; }

    public string? FooterText { get; set; }
}
