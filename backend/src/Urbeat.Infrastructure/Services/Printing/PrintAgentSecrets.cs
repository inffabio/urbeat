using System.Security.Cryptography;

namespace Urbeat.Infrastructure.Services.Printing;

/// <summary>
/// Random values shared by the print-agent contract: the pairing code the seller reads off the
/// dashboard and the opaque device token the app stores in its AndroidKeyStore. Both are generated
/// server-side and stored only as <c>ITokenHasher</c> digests.
/// </summary>
public static class PrintAgentSecrets
{
    /// <summary>32 symbols: A–Z without I and O, plus 2–9. Never produces a character that reads as another.</summary>
    private const string CodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    public const int CodeLength = 6;

    /// <summary>32 random bytes as base64url without padding. The app must keep exactly this length.</summary>
    public const int TokenLength = 43;

    /// <summary>
    /// Six characters from <see cref="CodeAlphabet"/>. Taking a byte modulo 32 is unbiased because
    /// the alphabet length divides 256.
    /// </summary>
    public static string NewPairingCode()
    {
        Span<byte> bytes = stackalloc byte[CodeLength];
        RandomNumberGenerator.Fill(bytes);

        Span<char> code = stackalloc char[CodeLength];
        for (var index = 0; index < CodeLength; index++)
        {
            code[index] = CodeAlphabet[bytes[index] % CodeAlphabet.Length];
        }

        return new string(code);
    }

    public static string NewDeviceToken()
    {
        Span<byte> bytes = stackalloc byte[32];
        RandomNumberGenerator.Fill(bytes);

        return Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }
}
