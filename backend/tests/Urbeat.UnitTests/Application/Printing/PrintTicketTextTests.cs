using FluentAssertions;
using Urbeat.Application.Printing;

namespace Urbeat.UnitTests.Application.Printing;

/// <summary>
/// The encoder is the last boundary before the printer. Generic 58mm ESC/POS firmwares decode
/// bytes above 0x7E with a code page we never select, and some of them swallow the following
/// bytes (the "Maricá" cupom lost the accent, the line feed and the blank line, and the divider
/// ran over the address). The only encoding that prints the same on every code page — single-byte,
/// DBCS and UTF-8 — is printable ASCII, so no byte above 0x7E may ever leave the encoder.
/// </summary>
public sealed class PrintTicketTextTests
{
    [Fact]
    public void Folds_accented_latin1_text_to_printable_ascii()
    {
        var bytes = PrintTicketText.EncodeLatin1("Maricá");
        bytes.Should().Equal("Marica"u8.ToArray());
    }

    [Fact]
    public void Never_emits_a_byte_outside_printable_ascii()
    {
        // Every Latin-1 letter with a diacritic, plus ordinals, punctuation and typographic quotes.
        const string value = "ÁÀÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞß" +
                             "àáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿ" +
                             "ªº°·¡¿“”‘’–—…";

        var bytes = PrintTicketText.EncodeLatin1(value);

        bytes.Should().OnlyContain(b => b >= 0x20 && b <= 0x7e);
    }

    [Fact]
    public void Folds_common_portuguese_letters()
    {
        PrintTicketText.EncodeLatin1("Ação Confeitaria - José")
            .Should()
            .Equal("Acao Confeitaria - Jose"u8.ToArray());
    }

    [Fact]
    public void Keeps_astral_characters_as_two_question_marks()
    {
        PrintTicketText.EncodeLatin1("🍕").Should().Equal(0x3f, 0x3f);
    }
}
