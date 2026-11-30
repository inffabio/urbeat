using System.Security.Cryptography;

namespace Urbeat.Application.Printing;

/// <summary>
/// Renders a complete print job — every copy of every role — into the bytes the Android agent
/// writes to the printer. Mirrors the copy/role loop of <c>escpos-adapter.base.ts</c>.
/// </summary>
public static class EscPosRenderer
{
    private const int MinCopies = 1;
    private const int MaxCopies = 5;

    /// <summary>
    /// Copies are outer and roles inner: a two-copy kitchen/counter ticket leaves the printer as
    /// COZINHA, BALCAO, COZINHA, BALCAO — the order the dashboard has always used.
    /// </summary>
    public static byte[] RenderOrder(PrintableOrder order, PrintTicketConfig config)
    {
        using var output = new MemoryStream();
        // The dashboard prints `copies` tickets; a stored zero would print nothing at all, which on
        // this channel means an accepted order silently never reaches paper. The API validates 1..5,
        // so the clamp only guards corrupt rows.
        var copies = Math.Clamp(config.Copies, MinCopies, MaxCopies);

        for (var copy = 0; copy < copies; copy++)
        {
            foreach (var role in PrintTicketLayout.TicketRoles(config))
            {
                var lines = PrintTicketLayout.BuildOrderTicketLines(order, config, role, copy);
                output.Write(EscPosEncoder.EncodeTicketLines(lines, config.AutoCut));
            }
        }

        return output.ToArray();
    }

    /// <summary>Test page for the paired device; <paramref name="targetLabel"/> names the printer it reached.</summary>
    public static byte[] RenderTestTicket(
        PrintTicketConfig config,
        string targetLabel,
        DateTimeOffset now)
    {
        using var output = new MemoryStream();
        var copies = Math.Clamp(config.Copies, MinCopies, MaxCopies);

        for (var copy = 0; copy < copies; copy++)
        {
            var lines = PrintTicketLayout.BuildTestTicketLines(config, targetLabel, now, copy);
            output.Write(EscPosEncoder.EncodeTicketLines(lines, config.AutoCut));
        }

        return output.ToArray();
    }

    /// <summary>Lower-case hex SHA-256 of a payload; stored with the job so a re-send is verifiable.</summary>
    public static string Sha256Hex(byte[] payload) =>
        Convert.ToHexString(SHA256.HashData(payload)).ToLowerInvariant();
}
