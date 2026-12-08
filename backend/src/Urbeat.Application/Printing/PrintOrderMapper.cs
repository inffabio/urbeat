using System.Globalization;
using System.Text.Json;
using Urbeat.Domain.Entities;

namespace Urbeat.Application.Printing;

/// <summary>
/// Maps the persisted order onto the ticket models. Pure and free of EF on purpose: the dashboard
/// builds its <c>PrintableOrder</c> from the same API numbers, and every rule that decides what the
/// kitchen reads (address join, item summary, option precedence) lives here so it can be unit tested
/// byte for byte against the frontend fixtures.
/// </summary>
public static class PrintOrderMapper
{
    private const int MaxItemNameLength = 120;
    private const int MaxVariationLength = 40;
    private const int MaxItemNoteLength = 160;

    public static PrintTicketConfig ToConfig(StorePrinterConfig config, string? storeName) => new()
    {
        StoreName = storeName ?? string.Empty,
        PrinterName = config.PrinterName,
        PaperWidth = config.PaperWidth,
        Copies = config.Copies,
        AutoCut = config.AutoCut,
        PrintKitchenCopy = config.PrintKitchenCopy,
        PrintCounterCopy = config.PrintCounterCopy,
        PrintCustomerReceipt = config.PrintCustomerReceipt,
        PrintLogo = config.PrintLogo,
        HighlightOrderNumber = config.HighlightOrderNumber,
        PrintPhoneNumber = config.PrintPhoneNumber,
        PrintAddress = config.PrintAddress,
        PrintOrderNotes = config.PrintOrderNotes,
        PrintDeliveryDriver = config.PrintDeliveryDriver,
        PrintItemOptions = config.PrintItemOptions,
        ItemPriceLayout = config.ItemPriceLayout,
        FooterText = config.FooterText ?? string.Empty
    };

    /// <summary>Frozen copy of where the job must be printed, stored on the job row.</summary>
    public static PrintOrderTargetSnapshot ToTargetSnapshot(StorePrinterConfig config) => new(
        config.PrinterName,
        config.ConnectionType,
        config.WifiIpAddress,
        config.WifiPort,
        config.MacAddress);

    public static PrintableOrder ToPrintableOrder(
        Order order,
        IReadOnlyList<OrderItem> items,
        string? customerName,
        string? customerPhoneNumber,
        string? deliveryDriverName) => new()
    {
        Code = order.Code,
        CustomerName = customerName,
        CustomerPhoneNumber = customerPhoneNumber,
        DeliveryDriverName = deliveryDriverName,
        FulfillmentType = (int)order.FulfillmentType,
        PaymentMethod = (int)order.PaymentMethod,
        ItemsSummary = BuildItemsSummary(items),
        Items = items.Select(ToPrintableItem).ToList(),
        Subtotal = (double)order.Subtotal,
        DeliveryFee = (double)order.DeliveryFee,
        Total = (double)order.Total,
        AddressSummary = BuildAddressSummary(order),
        Notes = order.Notes
    };

    public static PrintableOrderItem ToPrintableItem(OrderItem item)
    {
        var variationName = PrintTicketText.Sanitize(item.VariationName, MaxVariationLength);
        var notes = PrintTicketText.Sanitize(item.Notes, MaxItemNoteLength);
        var optionNames = OptionNamesFor(item)
            .Select(name => PrintTicketText.Sanitize(name, name.Length))
            .Where(name => name.Length > 0)
            .ToList();

        return new PrintableOrderItem
        {
            Name = PrintTicketText.Sanitize(item.ProductName, MaxItemNameLength),
            Quantity = item.Quantity,
            UnitPrice = (double)item.UnitPrice,
            VariationName = variationName.Length > 0 ? variationName : null,
            // formatWeight clamps the same way the dashboard does; > 0 mirrors its guard.
            WeightGrams = item.WeightGrams is > 0 ? item.WeightGrams : null,
            OptionNames = optionNames,
            Notes = notes.Length > 0 ? notes : null
        };
    }

    /// <summary>
    /// Option names for the kitchen. When the priced snapshot exists it is canonical and the legacy
    /// name columns are ignored; otherwise the legacy columns are used. Prices are dropped: the item
    /// unit price already includes them.
    /// </summary>
    public static IReadOnlyList<string> OptionNamesFor(OrderItem item)
    {
        var fromSnapshot = item.OptionPricesJson is null
            ? new List<string>()
            : DeserializeOptionNames(item.OptionPricesJson);

        if (fromSnapshot.Count > 0) return fromSnapshot;

        return new[] { item.ChoiceOptionName, item.AdditionalNames }
            .Select(name => (name ?? string.Empty).Trim())
            .Where(name => name.Length > 0)
            .ToList();
    }

    private static List<string> DeserializeOptionNames(string json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];

        try
        {
            var options = JsonSerializer.Deserialize<List<OptionPriceSnapshot>>(
                json,
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true });

            return (options ?? [])
                .Select(option => (option.Name ?? string.Empty).Trim())
                .Where(name => name.Length > 0)
                .ToList();
        }
        catch (JsonException)
        {
            // A corrupt snapshot must not fail the ticket; the legacy names remain as a fallback.
            return [];
        }
    }

    /// <summary>`"2x X-Burger, 1x Coca"` — the fallback when no item has a printable name.</summary>
    private static string BuildItemsSummary(IReadOnlyList<OrderItem> items) =>
        string.Join(", ", items.Select(item =>
            $"{item.Quantity.ToString(CultureInfo.InvariantCulture)}x {item.ProductName}"));

    /// <summary>Address fields in the same order as the dashboard.</summary>
    private static string? BuildAddressSummary(Order order)
    {
        var parts = new[] { order.AddressStreet, order.AddressNumber, order.AddressComplement, order.AddressNeighborhood, order.AddressCity, order.AddressReference }
            .Where(part => !string.IsNullOrEmpty(part));

        var summary = string.Join(", ", parts);
        return summary.Length > 0 ? summary : null;
    }

    private sealed class OptionPriceSnapshot
    {
        public string? Name { get; init; }

        public decimal Price { get; init; }
    }
}
