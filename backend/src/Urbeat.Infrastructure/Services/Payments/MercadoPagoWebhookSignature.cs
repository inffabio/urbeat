using System.Security.Cryptography;
using System.Text;

namespace Urbeat.Infrastructure.Services.Payments;

/// <summary>
/// Validação da assinatura de webhook do Mercado Pago. O manifesto é montado exatamente como o
/// Mercado Pago documenta —
/// <c>id:[data.id];request-id:[x-request-id];ts:[ts];</c> — e comparado em tempo constante.
/// Nunca registra o segredo nem a assinatura recebida.
/// </summary>
public static class MercadoPagoWebhookSignature
{
    private static readonly TimeSpan MaxClockSkew = TimeSpan.FromMinutes(5);

    public static bool IsConfigured(string? secret) => !string.IsNullOrWhiteSpace(secret);

    /// <summary>
    /// Monta o manifesto assinado. Segmentos ausentes entram vazios, como o gateway faz.
    /// </summary>
    public static string BuildManifest(string? dataId, string? requestId, string ts)
    {
        return $"id:{dataId};request-id:{requestId};ts:{ts};";
    }

    public static bool IsValid(
        string? xSignature,
        string? xRequestId,
        string? dataId,
        string secret,
        DateTimeOffset nowUtc,
        out string? failureReason)
    {
        failureReason = null;

        if (string.IsNullOrWhiteSpace(secret))
        {
            failureReason = "not_configured";
            return false;
        }

        if (string.IsNullOrWhiteSpace(xSignature))
        {
            failureReason = "missing_signature";
            return false;
        }

        string? ts = null;
        string? v1 = null;

        foreach (var part in xSignature.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var separator = part.IndexOf('=', StringComparison.Ordinal);
            if (separator <= 0)
            {
                continue;
            }

            var key = part[..separator];
            var value = part[(separator + 1)..];

            if (string.Equals(key, "ts", StringComparison.Ordinal))
            {
                ts = value;
            }
            else if (string.Equals(key, "v1", StringComparison.Ordinal))
            {
                v1 = value;
            }
        }

        if (string.IsNullOrWhiteSpace(ts) || string.IsNullOrWhiteSpace(v1))
        {
            failureReason = "malformed_signature";
            return false;
        }

        if (v1.Length != 64)
        {
            failureReason = "malformed_signature";
            return false;
        }

        if (!long.TryParse(ts, out var timestamp))
        {
            failureReason = "malformed_signature";
            return false;
        }

        DateTimeOffset signedAt;
        try
        {
            // O manifesto usa o `ts` cru, então a magnitude não altera a assinatura: só precisa
            // ser lida corretamente. O Mercado Pago já enviou segundos e milissegundos; 13 dígitos
            // a partir de 2001 em milissegundos e em segundos só seriam alcançados no ano 33658.
            signedAt = ts.TrimStart('-').Length >= 13
                ? DateTimeOffset.FromUnixTimeMilliseconds(timestamp)
                : DateTimeOffset.FromUnixTimeSeconds(timestamp);
        }
        catch (ArgumentOutOfRangeException)
        {
            failureReason = "malformed_signature";
            return false;
        }

        if ((nowUtc - signedAt).Duration() > MaxClockSkew)
        {
            failureReason = "timestamp_out_of_window";
            return false;
        }

        byte[] providedSignature;
        try
        {
            providedSignature = Convert.FromHexString(v1);
        }
        catch (FormatException)
        {
            failureReason = "malformed_signature";
            return false;
        }

        var manifest = BuildManifest(dataId, xRequestId, ts);
        var expectedSignature = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(manifest));

        if (!CryptographicOperations.FixedTimeEquals(expectedSignature, providedSignature))
        {
            failureReason = "invalid_signature";
            return false;
        }

        return true;
    }
}
