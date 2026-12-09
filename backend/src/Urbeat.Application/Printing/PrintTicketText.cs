using System.Globalization;
using System.Text;

namespace Urbeat.Application.Printing;

/// <summary>
/// The text primitives every thermal ticket is built from, ported byte-for-byte from
/// <c>frontend/src/app/features/seller-printing/printable-item.mapper.ts</c>.
/// </summary>
/// <remarks>
/// The server renders the ESC/POS payload for the Android agent, while the dashboard renders the same
/// ticket in TypeScript. Any divergence here is a difference the seller sees on paper, so the port
/// deliberately keeps the JavaScript semantics (UTF-16 length, code-point iteration, JS whitespace
/// class) instead of the more natural C# ones. A shared golden-fixture test in both test suites is what
/// keeps the two implementations honest.
/// </remarks>
public static class PrintTicketText
{
    /// <summary>JavaScript's <c>\s</c> class. Deliberately not <see cref="char.IsWhiteSpace"/>, which differs.</summary>
    public static bool IsJavaScriptWhitespace(int codePoint) => codePoint switch
    {
        0x0009 or 0x000A or 0x000B or 0x000C or 0x000D or 0x0020 or 0x00A0 => true,
        0x1680 => true,
        >= 0x2000 and <= 0x200A => true,
        0x2028 or 0x2029 or 0x202F or 0x205F or 0x3000 or 0xFEFF => true,
        _ => false
    };

    /// <summary>True for the lone surrogates a malformed string can contain.</summary>
    private static bool IsSurrogate(int codePoint) => codePoint is >= 0xD800 and <= 0xDFFF;

    /// <summary>Length in UTF-16 units of the code point starting at <paramref name="index"/>.</summary>
    private static int CodePointLength(string value, int index) =>
        char.IsHighSurrogate(value[index]) && index + 1 < value.Length && char.IsLowSurrogate(value[index + 1])
            ? 2
            : 1;

    /// <summary>
    /// Line-safe text for a printer that interprets control bytes as commands. Drops C0/C1 controls
    /// (an ESC or a NUL must never reach the printer), lone surrogates and the Unicode line/paragraph
    /// separators, collapses every whitespace run (including U+00A0) into one space, trims and caps the
    /// length, marking the cut with "..." so a truncated value is never mistaken for the real one.
    /// </summary>
    public static string Sanitize(string? value, int maxLength)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;

        var output = new StringBuilder(value.Length);
        var outputLength = 0;
        var pendingSpace = false;

        for (var index = 0; index < value.Length;)
        {
            var codePointLength = CodePointLength(value, index);
            var codePoint = codePointLength == 2
                ? char.ConvertToUtf32(value[index], value[index + 1])
                : value[index];
            index += codePointLength;

            if (IsJavaScriptWhitespace(codePoint))
            {
                pendingSpace = outputLength > 0;
                continue;
            }

            if (codePoint < 0x20 || (codePoint >= 0x7f && codePoint <= 0x9f)
                || codePoint == 0x2028 || codePoint == 0x2029)
            {
                continue;
            }

            // A lone surrogate cannot be encoded; drop it instead of emitting a replacement byte.
            if (IsSurrogate(codePoint)) continue;

            if (pendingSpace)
            {
                output.Append(' ');
                outputLength += 1;
                pendingSpace = false;
            }

            if (codePointLength == 2)
            {
                output.Append(value, index - 2, 2);
            }
            else
            {
                output.Append((char)codePoint);
            }

            outputLength += codePointLength;
            // One character past the cap is enough to know the text was cut.
            if (outputLength > maxLength) break;
        }

        return MarkCut(output.ToString(), maxLength);
    }

    /// <summary>
    /// Printable ASCII (0xA0-0xFF) for a printable Latin-1 byte (0xA1-0xFF), one 95-character row.
    /// A generic 58mm firmware decodes bytes above 0x7E with a code page we never select; one such
    /// firmware swallowed an accented byte and the two line feeds after it, so the divider overlapped
    /// the address ("…, ITAIPUACU, Maric"). Folding to ASCII prints the same on every code page.
    /// </summary>
    private const string Latin1ToAscii = "!????|???a<--? o+23 u?- 1o>????AAAAAAACEEEEIIIIDNOOOOOxOUUUUYPsaaaaaaaceeeeiiiidnooooo/ouuuuypy";

    /// <summary>
    /// Last line of defence before the printer: printable ASCII with every control character
    /// neutralised and every Latin-1 letter folded to its ASCII base. Mirrors <c>encodeLatin1</c>,
    /// including its per-UTF-16-unit handling, so an astral character becomes two '?' bytes exactly
    /// as it does on the dashboard and no byte above 0x7E ever reaches the paper.
    /// </summary>
    public static byte[] EncodeLatin1(string value)
    {
        var bytes = new byte[value.Length];
        for (var index = 0; index < value.Length; index++)
        {
            var unit = value[index];
            bytes[index] = unit switch
            {
                < (char)0x20 => 0x20,
                >= (char)0x7f and <= (char)0xa0 => 0x20,
                >= (char)0xd800 and <= (char)0xdfff => 0x3f,
                > (char)0xff => 0x3f,
                >= (char)0xa1 => (byte)Latin1ToAscii[unit - 0xa1],
                _ => (byte)unit
            };
        }

        return bytes;
    }

    /// <summary>
    /// Greedy word wrap capped at <paramref name="maxLines"/>. A word longer than the line is split
    /// into chunks (never dropped) and the last line of a capped wrap is marked with "..." so nothing
    /// disappears silently.
    /// </summary>
    public static IReadOnlyList<string> WrapWords(string value, int budget, int maxLines)
    {
        var lines = new List<string>();
        var current = new StringBuilder();

        foreach (var word in SplitWords(value))
        {
            foreach (var piece in SplitLongWord(word, budget))
            {
                if (current.Length == 0)
                {
                    current.Append(piece);
                }
                else if (current.Length + 1 + piece.Length <= budget)
                {
                    current.Append(' ').Append(piece);
                }
                else
                {
                    lines.Add(current.ToString());
                    current.Clear().Append(piece);
                }
            }
        }

        if (current.Length > 0) lines.Add(current.ToString());

        if (maxLines > 0 && lines.Count > maxLines)
        {
            lines.RemoveRange(maxLines, lines.Count - maxLines);
            lines[maxLines - 1] = TruncateWithEllipsis(lines[maxLines - 1], budget);
        }

        return lines;
    }

    /// <summary>Truncates to the paper width, marking the cut so nothing disappears silently.</summary>
    public static string TruncateToWidth(string value, int width) => MarkCut(value, width);

    /// <summary>
    /// Deterministic "R$ 1.234,50". Never uses a culture's currency format: pt-BR inserts a
    /// non-breaking space after "R$", which ESC/POS would print as an accent on CP437/CP850.
    /// </summary>
    public static string FormatBrl(double value)
    {
        var safe = double.IsFinite(value) ? value : 0d;
        var negative = safe < 0;
        var centsTotal = (long)Math.Round(Math.Abs(safe) * 100, MidpointRounding.AwayFromZero);
        var whole = centsTotal / 100;
        var cents = (centsTotal % 100).ToString("D2", CultureInfo.InvariantCulture);

        return string.Concat(negative ? "-" : string.Empty, "R$ ", GroupThousands(whole), ",", cents);
    }

    /// <summary>"600 g" / "1 kg" / "1,5 kg" — comma decimals to match the receipt's BRL formatting.</summary>
    public static string? FormatWeight(int? grams)
    {
        if (grams is null || grams <= 0) return null;

        var safeGrams = Math.Min(grams.Value, 999_999);
        if (safeGrams < 1000) return $"{safeGrams} g";

        var text = (safeGrams / 1000.0)
            .ToString("F3", CultureInfo.InvariantCulture)
            .TrimEnd('0')
            .TrimEnd('.');
        return $"{text.Replace('.', ',')} kg";
    }

    /// <summary>JavaScript <c>String.prototype.trimEnd</c>, limited to its whitespace class.</summary>
    public static string TrimEndJs(string value)
    {
        var end = value.Length;
        while (end > 0)
        {
            var start = end - 1;
            var codePoint = char.IsLowSurrogate(value[start]) && start > 0 && char.IsHighSurrogate(value[start - 1])
                ? char.ConvertToUtf32(value[start - 1], value[start])
                : value[start];
            if (!IsJavaScriptWhitespace(codePoint)) break;
            end -= codePoint > 0xFFFF ? 2 : 1;
        }

        return end == value.Length ? value : value[..end];
    }

    private static string GroupThousands(long value)
    {
        var digits = value.ToString(CultureInfo.InvariantCulture);
        var builder = new StringBuilder(digits.Length + digits.Length / 3);
        for (var index = 0; index < digits.Length; index++)
        {
            if (index > 0 && (digits.Length - index) % 3 == 0) builder.Append('.');
            builder.Append(digits[index]);
        }

        return builder.ToString();
    }

    /// <summary>Splits on the JavaScript whitespace class, dropping empty tokens.</summary>
    private static List<string> SplitWords(string value)
    {
        var words = new List<string>();
        var start = -1;

        for (var index = 0; index < value.Length; index++)
        {
            if (IsJavaScriptWhitespace(value[index]))
            {
                if (start >= 0)
                {
                    words.Add(value[start..index]);
                    start = -1;
                }
            }
            else if (start < 0)
            {
                start = index;
            }
        }

        if (start >= 0) words.Add(value[start..]);
        return words;
    }

    private static IEnumerable<string> SplitLongWord(string word, int budget)
    {
        if (word.Length <= budget)
        {
            yield return word;
            yield break;
        }

        for (var start = 0; start < word.Length; start += budget)
        {
            yield return word.Substring(start, Math.Min(budget, word.Length - start));
        }
    }

    /// <summary>Keeps as much as fits plus "...". Same rule on both renderers.</summary>
    private static string TruncateWithEllipsis(string value, int budget)
    {
        if (budget <= 3) return new string('.', Math.Max(0, budget));
        var text = TrimEndJs(value);
        return text.Length + 3 <= budget
            ? text + "..."
            : text[..(budget - 3)] + "...";
    }

    private static string MarkCut(string value, int budget)
    {
        var text = TrimEndJs(value);
        return text.Length <= budget ? text : TruncateWithEllipsis(text, budget);
    }
}
