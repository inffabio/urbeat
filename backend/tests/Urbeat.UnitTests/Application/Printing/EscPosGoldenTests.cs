using System.Text;
using System.Text.Json;
using FluentAssertions;
using Urbeat.Application.Printing;

namespace Urbeat.UnitTests.Application.Printing;

/// <summary>
/// Locks <see cref="EscPosRenderer"/> to the dashboard's TypeScript renderer. Both test suites read
/// the same <c>escpos-golden.json</c>: this class proves the server produces the identical byte
/// stream the browser/Bluetooth path produces today, which is the whole contract of the server-agent
/// channel — the Android device only writes these bytes to the socket.
/// </summary>
public sealed class EscPosGoldenTests
{
    /// <summary>
    /// The fixture lives in the frontend project, next to the renderer it was recorded from, so a
    /// layout change and its recorded bytes are always edited in the same place.
    /// </summary>
    private static readonly string GoldenPath = Path.Combine(
        FindRepositoryRoot(),
        "frontend",
        "src",
        "app",
        "features",
        "seller-printing",
        "escpos",
        "escpos-golden.json");

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    public static IEnumerable<object[]> CaseNames() =>
        Load().Cases.Select(goldenCase => new object[] { goldenCase.Name });

    [Fact]
    public void Fixture_covers_the_shapes_that_matter()
    {
        Load().Cases.Should().HaveCountGreaterThanOrEqualTo(4);
    }

    [Theory]
    [MemberData(nameof(CaseNames))]
    public void Order_payload_matches_the_dashboard_renderer(string caseName)
    {
        var goldenCase = Load().Cases.Single(item => item.Name == caseName);
        var config = goldenCase.ToConfig();

        var payload = EscPosRenderer.RenderOrder(goldenCase.ToOrder(), config);

        Convert.ToHexString(payload).ToLowerInvariant().Should().Be(
            goldenCase.OrderHex,
            "the server and the dashboard must print the same bytes for '{0}'",
            caseName);
    }

    [Theory]
    [MemberData(nameof(CaseNames))]
    public void Test_page_payload_matches_the_dashboard_renderer(string caseName)
    {
        var goldenCase = Load().Cases.Single(item => item.Name == caseName);
        var config = goldenCase.ToConfig();

        var payload = EscPosRenderer.RenderTestTicket(
            config,
            goldenCase.TargetLabel,
            DateTimeOffset.Parse(goldenCase.Now, System.Globalization.CultureInfo.InvariantCulture));

        Convert.ToHexString(payload).ToLowerInvariant().Should().Be(
            goldenCase.TestHex,
            "the server and the dashboard must print the same test page for '{0}'",
            caseName);
    }

    [Fact]
    public void Payload_hash_is_lower_case_sha256_of_the_rendered_bytes()
    {
        var goldenCase = Load().Cases[0];
        var payload = EscPosRenderer.RenderOrder(goldenCase.ToOrder(), goldenCase.ToConfig());

        EscPosRenderer.Sha256Hex(payload).Should()
            .MatchRegex("^[0-9a-f]{64}$")
            .And.Be(Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(payload)).ToLowerInvariant());
    }

    [Fact]
    public void Astral_characters_become_two_question_marks_like_the_dashboard()
    {
        // U+1F355 is one code point in the sanitizer but two UTF-16 units to encodeLatin1.
        PrintTicketText.EncodeLatin1("🍕").Should().Equal(0x3f, 0x3f);
        PrintTicketText.Sanitize("🍕", 10).Should().Be("🍕");
    }

    private static GoldenFile Load()
    {
        var json = File.ReadAllText(GoldenPath, Encoding.UTF8);
        return JsonSerializer.Deserialize<GoldenFile>(json, JsonOptions)
               ?? throw new InvalidOperationException($"Golden fixture at {GoldenPath} is empty.");
    }

    private static string FindRepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null)
        {
            if (Directory.Exists(Path.Combine(directory.FullName, "frontend")) &&
                Directory.Exists(Path.Combine(directory.FullName, "backend")))
            {
                return directory.FullName;
            }

            directory = directory.Parent;
        }

        throw new InvalidOperationException("Could not locate the repository root from the test output directory.");
    }

    private sealed class GoldenFile
    {
        public List<GoldenCase> Cases { get; init; } = [];
    }

    private sealed class GoldenCase
    {
        public string Name { get; init; } = string.Empty;

        public GoldenConfig Config { get; init; } = new();

        public GoldenOrder Order { get; init; } = new();

        public string TargetLabel { get; init; } = string.Empty;

        public string Now { get; init; } = string.Empty;

        public string OrderHex { get; init; } = string.Empty;

        public string TestHex { get; init; } = string.Empty;

        public PrintTicketConfig ToConfig() => new()
        {
            StoreName = Config.StoreName,
            PrinterName = Config.PrinterName,
            PaperWidth = Config.PaperWidth,
            Copies = Config.Copies,
            AutoCut = Config.AutoCut,
            PrintKitchenCopy = Config.PrintKitchenCopy,
            PrintCounterCopy = Config.PrintCounterCopy,
            PrintCustomerReceipt = Config.PrintCustomerReceipt,
            PrintLogo = Config.PrintLogo,
            HighlightOrderNumber = Config.HighlightOrderNumber,
            PrintPhoneNumber = Config.PrintPhoneNumber,
            PrintAddress = Config.PrintAddress,
            PrintOrderNotes = Config.PrintOrderNotes,
            PrintDeliveryDriver = Config.PrintDeliveryDriver,
            PrintItemOptions = Config.PrintItemOptions,
            ItemPriceLayout = Config.ItemPriceLayout,
            FooterText = Config.FooterText
        };

        public PrintableOrder ToOrder() => new()
        {
            Code = Order.Code,
            CustomerName = Order.CustomerName,
            CustomerPhoneNumber = Order.CustomerPhoneNumber,
            DeliveryDriverName = Order.DeliveryDriverName,
            FulfillmentType = Order.FulfillmentType,
            PaymentMethod = Order.PaymentMethod,
            ItemsSummary = Order.ItemsSummary,
            Items = Order.Items.Select(ToItem).ToList(),
            Total = Order.Total,
            AddressSummary = Order.AddressSummary,
            Notes = Order.Notes
        };

        private static PrintableOrderItem ToItem(GoldenItem item) => new()
        {
            Name = item.Name,
            Quantity = item.Quantity,
            UnitPrice = item.UnitPrice,
            VariationName = item.VariationName,
            WeightGrams = item.WeightGrams,
            OptionNames = item.OptionNames ?? [],
            Notes = item.Notes
        };
    }

    private sealed class GoldenConfig
    {
        public string StoreName { get; init; } = string.Empty;

        public string PrinterName { get; init; } = string.Empty;

        public string PaperWidth { get; init; } = "58mm";

        public int Copies { get; init; } = 1;

        public bool AutoCut { get; init; }

        public bool PrintKitchenCopy { get; init; }

        public bool PrintCounterCopy { get; init; }

        public bool PrintCustomerReceipt { get; init; }

        public bool PrintLogo { get; init; }

        public bool HighlightOrderNumber { get; init; }

        public bool PrintPhoneNumber { get; init; }

        public bool PrintAddress { get; init; }

        public bool PrintOrderNotes { get; init; }

        public bool PrintDeliveryDriver { get; init; }

        public bool PrintItemOptions { get; init; }

        public string ItemPriceLayout { get; init; } = "auto";

        public string FooterText { get; init; } = string.Empty;
    }

    private sealed class GoldenOrder
    {
        public string Code { get; init; } = string.Empty;

        public string? CustomerName { get; init; }

        public string? CustomerPhoneNumber { get; init; }

        public string? DeliveryDriverName { get; init; }

        public int? FulfillmentType { get; init; }

        public int? PaymentMethod { get; init; }

        public string? ItemsSummary { get; init; }

        public List<GoldenItem> Items { get; init; } = [];

        public double Total { get; init; }

        public string? AddressSummary { get; init; }

        public string? Notes { get; init; }
    }

    private sealed class GoldenItem
    {
        public string Name { get; init; } = string.Empty;

        public int Quantity { get; init; }

        public double UnitPrice { get; init; }

        public string? VariationName { get; init; }

        public int? WeightGrams { get; init; }

        public List<string>? OptionNames { get; init; }

        public string? Notes { get; init; }
    }
}
