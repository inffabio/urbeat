namespace Urbeat.Application.Printing;

/// <summary>
/// The one ESC/POS byte encoder, mirroring <c>escpos/escpos-encoder.ts</c>. State commands
/// (alignment, bold, double size) are emitted only when the state changes, so a printer never
/// re-processes a command for every line.
/// </summary>
/// <remarks>
/// Paper width is deliberately absent: the layout already truncated every line and picked the
/// divider width, so the byte stream depends only on what will be printed.
/// </remarks>
public static class EscPosEncoder
{
    private const byte Esc = 0x1b;
    private const byte Gs = 0x1d;
    private const byte Lf = 0x0a;

    /// <summary>Renders a prepared ticket as one ESC/POS byte stream.</summary>
    public static byte[] EncodeTicketLines(IReadOnlyList<TicketLine> lines, bool autoCut)
    {
        using var output = new MemoryStream();

        // ESC @ — reset to the printer's power-on state.
        output.Write([Esc, 0x40]);

        TicketAlign? align = null;
        foreach (var line in lines)
        {
            if (align != line.Align)
            {
                output.Write([Esc, 0x61, (byte)line.Align]);
                align = line.Align;
            }

            if (line.Bold) output.Write([Esc, 0x45, 0x01]);
            if (line.DoubleSize) output.Write([Gs, 0x21, 0x11]);

            // encodeLatin1 neutralises every control byte: no customer-controlled string can reach
            // the printer as an ESC or a cut.
            output.Write(PrintTicketText.EncodeLatin1(line.Text));
            output.WriteByte(Lf);

            if (line.DoubleSize) output.Write([Gs, 0x21, 0x00]);
            if (line.Bold) output.Write([Esc, 0x45, 0x00]);
        }

        AppendFeedAndCut(output, autoCut);
        return output.ToArray();
    }

    /// <summary>
    /// Ends the ticket with the feed the paper needs to clear the tear bar, then the cut when the
    /// store asked for one. Never re-initialises: an <c>ESC @</c> after printing makes some printers
    /// (the TC-163 among them) feed paper continuously until the next job.
    /// </summary>
    private static void AppendFeedAndCut(Stream output, bool autoCut)
    {
        for (var index = 0; index < 4; index++) output.WriteByte(Lf);
        if (autoCut) output.Write([Esc, 0x64, 0x03]);
        output.WriteByte(Lf);
        output.WriteByte(Lf);
    }
}
