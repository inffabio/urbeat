using System.Text;
using FluentAssertions;
using Urbeat.Application.Printing;

namespace Urbeat.UnitTests.Application.Printing;

/// <summary>
/// The cupom that lost the end of the address ("…, ITAIPUACU, Maric" + divider) carried one
/// accented byte right before the line feed and the blank line. A generic 58mm firmware decoding
/// bytes above 0x7E with a code page we never select swallowed that byte and the two line feeds
/// after it, so the divider started at column 16 and broke over the address. Nothing but printable
/// ASCII may therefore reach the paper — proven here on the whole rendered ticket, not just on the
/// encoder's inputs.
/// </summary>
public sealed class PrintTicketAsciiPayloadTests
{
    [Fact]
    public void Accented_address_renders_as_printable_ascii_only()
    {
        var order = new PrintableOrder
        {
            Code = "000002A",
            CustomerName = "Aurea Alves",
            CustomerPhoneNumber = "21995485521",
            DeliveryDriverName = "Marcelinho",
            FulfillmentType = 1,
            PaymentMethod = 6,
            AddressSummary = "Rua Projetada, ITAIPUACU, Maricá",
            Total = 93,
            Items =
            [
                new PrintableOrderItem { Name = "Mocha (Medio)", Quantity = 1, UnitPrice = 38 },
                new PrintableOrderItem { Name = "Macchiato (Grande)", Quantity = 1, UnitPrice = 55 }
            ]
        };

        var config = new PrintTicketConfig { PrintCounterCopy = true };
        var text = DecodeText(EscPosRenderer.RenderOrder(order, config));

        text.Should().MatchRegex("^[\\x0a\\x20-\\x7e]*$");
        text.Should().Contain("Marica");
        text.Should().NotContain("Maricá");
        // The printer must receive the divider as its own full-width line right after the address.
        text.Should().Contain($"ITAIPUACU, Marica\n\n{new string('-', 32)}\n");
    }

    /// <summary>
    /// Reads the payload back as paper: everything the encoder writes between text bytes is one of
    /// its own commands (<c>ESC @</c>, <c>ESC a</c>, <c>ESC E</c>, <c>GS !</c>, <c>ESC d</c>), so
    /// skipping them by length recovers the exact characters the printer receives.
    /// </summary>
    private static string DecodeText(byte[] payload)
    {
        var builder = new StringBuilder(payload.Length);

        for (var index = 0; index < payload.Length; index++)
        {
            switch (payload[index])
            {
                case 0x1b:
                    // ESC @ takes no argument; 47 (`E`), 61 (`a`) and 64 (`d`) take one.
                    index += payload[index + 1] == 0x40 ? 1 : 2;
                    break;
                case 0x1d:
                    // GS ! n
                    index += 2;
                    break;
                default:
                    builder.Append((char)payload[index]);
                    break;
            }
        }

        return builder.ToString();
    }
}
