using FluentAssertions;
using Urbeat.Application.Printing;
using Urbeat.Domain.Entities;

namespace Urbeat.UnitTests.Application.Printing;

public sealed class PrintOrderMapperTests
{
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
