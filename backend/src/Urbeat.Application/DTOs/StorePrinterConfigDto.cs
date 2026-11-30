using System.ComponentModel.DataAnnotations;

namespace Urbeat.Application.Dtos;

public sealed class StorePrinterConfigRequestDto
{
    [Required]
    public Guid PrinterPresetId { get; set; }

    [MaxLength(120)]
    public string PrinterName { get; set; } = string.Empty;

    // Nullable and optional: a non-empty value must be a transport the clients implement. Note that
    // `[RegularExpression]` passes null *and* the empty string (it only guards non-empty values), so
    // the service folds blanks to null rather than adding `[Required]` for an optional field. The
    // anchors are `\A`/`\z` on purpose: `$` also matches before a trailing newline, which would let
    // `"wifi\n"` through.
    [MaxLength(30)]
    [RegularExpression(@"\A(android-bluetooth|browser-print|mock|wifi|local-agent)\z")]
    public string? ConnectionType { get; set; }

    [MaxLength(50)]
    public string? MacAddress { get; set; }

    // Who consumes the print job of an accepted order. `browser` keeps today's behaviour (the open
    // dashboard prints); `server-agent` hands it to the paired Android device. Defaulted so an older
    // client that does not know the field cannot switch a store to the agent by accident.
    [Required]
    [MaxLength(20)]
    [RegularExpression(@"\A(browser|server-agent)\z")]
    public string DeliveryMode { get; set; } = "browser";

    [MaxLength(45)]
    public string? WifiIpAddress { get; set; }

    [Range(1, 65535)]
    public int WifiPort { get; set; } = 9100;

    [Range(1, 5)]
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

    public bool PrintItemOptions { get; set; } = true;

    // `[Required]` matters here: `[RegularExpression]` alone accepts an empty string, and an empty
    // paper width would collapse the ticket layout to the 32-column fallback.
    [Required]
    [MaxLength(20)]
    [RegularExpression(@"^(auto|two-lines)$")]
    public string ItemPriceLayout { get; set; } = "auto";

    [Required]
    [MaxLength(10)]
    [RegularExpression(@"^(58mm|80mm)$")]
    public string PaperWidth { get; set; } = "58mm";

    [MaxLength(80)]
    public string? PrinterCatalogId { get; set; }

    [MaxLength(200)]
    public string? FooterText { get; set; }
}

public sealed class StorePrinterConfigResponseDto
{
    public Guid Id { get; set; }
    public Guid StoreId { get; set; }
    public Guid PrinterPresetId { get; set; }
    public string PrinterName { get; set; } = string.Empty;
    public string? ConnectionType { get; set; }
    public string? MacAddress { get; set; }
    public string DeliveryMode { get; set; } = "browser";
    public string? WifiIpAddress { get; set; }
    public int WifiPort { get; set; }
    public int Copies { get; set; }
    public bool AutoPrint { get; set; }
    public bool AutoCut { get; set; }
    public bool PrintKitchenCopy { get; set; }
    public bool PrintCounterCopy { get; set; }
    public bool PrintCustomerReceipt { get; set; }
    public bool PrintLogo { get; set; }
    public bool HighlightOrderNumber { get; set; }
    public bool PrintPhoneNumber { get; set; }
    public bool PrintAddress { get; set; }
    public bool PrintOrderNotes { get; set; }
    public bool PrintDeliveryDriver { get; set; }
    public bool PrintItemOptions { get; set; }
    public string ItemPriceLayout { get; set; } = "auto";
    public string PaperWidth { get; set; } = "58mm";
    public string? PrinterCatalogId { get; set; }
    public string? FooterText { get; set; }
}
