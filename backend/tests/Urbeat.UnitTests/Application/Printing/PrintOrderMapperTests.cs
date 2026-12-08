using FluentAssertions;
using Urbeat.Application.Printing;
using Urbeat.Domain.Entities;

namespace Urbeat.UnitTests.Application.Printing;

public sealed class PrintOrderMapperTests
{
    [Fact]
    public void Omits_state_and_postal_code_from_printed_address()
    {
        var order = new Order { AddressStreet = "Rua A", AddressCity = "Cidade", AddressState = "SP", AddressCep = "12345-678", AddressReference = "Perto da praça" };
        var printable = PrintOrderMapper.ToPrintableOrder(order, [], null, null, null);
        printable.AddressSummary.Should().Be("Rua A, Cidade, Perto da praça");
    }

    [Fact]
    public void Prints_authoritative_subtotal_and_delivery_fee()
    {
        var order = new Order { Subtotal = 28m, DeliveryFee = 5m, Total = 33m, FulfillmentType = FulfillmentType.Delivery };
        var printable = PrintOrderMapper.ToPrintableOrder(order, [], null, null, null);
        var lines = PrintTicketLayout.BuildOrderTicketLines(printable, new PrintTicketConfig(), "");
        lines.Select(line => line.Text).Should().Contain("Subtotal R$ 28,00").And.Contain("Entrega R$ 5,00").And.Contain("TOTAL R$ 33,00");
    }

    [Theory]
    [InlineData(32)]
    [InlineData(48)]
    public void Prints_all_options_and_wraps_long_names(int width)
    {
        var longName = new string('X', 90);
        var source = new OrderItem { ProductName = "Hamburguer", AdditionalNames = longName };
        var mapped = PrintOrderMapper.ToPrintableItem(source);
        mapped.OptionNames.Should().ContainSingle().Which.Should().Be(longName);
        var item = new PrintableOrderItem { Name = "Hamburguer", OptionNames = ["A", "B", "C", "D", "E", longName] };
        var lines = PrintTicketItems.BuildItemDetailLines(item, width, true).Select(line => line.Text).ToList();
        lines.Should().Contain("  + E");
        lines.Should().NotContain(line => line.Contains("nao impressas"));
        lines.Should().OnlyContain(line => line.Length <= width);
        string.Concat(lines.Skip(5).Select(line => line.TrimStart(' ', '+'))).Should().Be(longName);
    }

    [Theory]
    [InlineData("Apartamento 42", "Rua Exemplo, 12, Apartamento 42, Centro, Cidade")]
    [InlineData(null, "Rua Exemplo, 12, Centro, Cidade")]
    public void Includes_complement_when_present(string? complement, string expected)
    {
        var order = new Order
        {
            AddressStreet = "Rua Exemplo",
            AddressNumber = "12",
            AddressComplement = complement,
            AddressNeighborhood = "Centro",
            AddressCity = "Cidade"
        };

        var printable = PrintOrderMapper.ToPrintableOrder(order, [], null, null, null);

        printable.AddressSummary.Should().Be(expected);
    }
}
