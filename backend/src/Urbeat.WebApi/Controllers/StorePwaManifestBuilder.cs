using Urbeat.Application.DTOs;
using System.Text.Json.Serialization;

namespace Urbeat.WebApi.Controllers;

/// <summary>Builds an isolated PWA manifest without changing the persisted store logo URL.</summary>
public static class StorePwaManifestBuilder
{
    private static readonly (int Size, string FallbackUrl)[] IconSizes =
    [
        (192, "/assets/images/icon-maskable-192.png"),
        (512, "/assets/images/icon-maskable-512.png")
    ];

    public static StorePwaManifest Build(StorePublicDetailsDto store, string? configuredCloudName)
    {
        return new StorePwaManifest(
            store.Name,
            $"/pwa/store/{store.Id:D}",
            $"/{store.Slug}/",
            $"/{store.Slug}/",
            "standalone",
            IconSizes.Select(icon => new StorePwaManifestIcon(
                TryBuildCloudinaryDeliveryUrl(store.LogoUrl, configuredCloudName, icon.Size) ?? icon.FallbackUrl,
                $"{icon.Size}x{icon.Size}",
                "image/png",
                "any maskable")).ToArray());
    }

    public static string? TryBuildCloudinaryDeliveryUrl(string? logoUrl, string? configuredCloudName, int size)
    {
        if (size is not (192 or 512) || string.IsNullOrWhiteSpace(logoUrl) || string.IsNullOrWhiteSpace(configuredCloudName) ||
            !Uri.TryCreate(logoUrl, UriKind.Absolute, out var uri) ||
            uri.Scheme != Uri.UriSchemeHttps ||
            !string.Equals(uri.Host, "res.cloudinary.com", StringComparison.OrdinalIgnoreCase) ||
            uri.Port != 443 || uri.UserInfo.Length != 0 || uri.Query.Length != 0 || uri.Fragment.Length != 0 ||
            uri.OriginalString.Contains('%'))
        {
            return null;
        }

        var segments = uri.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length < 5 ||
            !string.Equals(segments[0], configuredCloudName, StringComparison.Ordinal) ||
            segments[1] != "image" || segments[2] != "upload" ||
            segments.Any(segment => segment.Contains('%') || segment is "." or ".."))
        {
            return null;
        }

        // Require an explicit, browser-safe raster extension on the public-id path. This excludes
        // extensionless assets and formats such as SVG whose active content is unsuitable for icons.
        var assetPathStart = segments[3].StartsWith('v') && segments[3].Length > 1 &&
                             segments[3][1..].All(char.IsAsciiDigit) ? 4 : 3;
        if (segments.Length <= assetPathStart)
        {
            return null;
        }

        var filename = segments[^1];
        var extension = Path.GetExtension(filename);
        if (extension.Length == 0 || !new[] { ".png", ".jpg", ".jpeg", ".webp", ".avif" }
                .Contains(extension, StringComparer.OrdinalIgnoreCase))
        {
            return null;
        }

        // Fit the full source into a centered square whose diagonal is under 80% of the
        // canvas (the maskable-icon safe circle). Then pad to the advertised dimensions.
        // This keeps even square logos' corners inside the safe circle; c_pad alone would not.
        // f_png guarantees image/png.
        var safeBoxSize = (int)Math.Floor(size * 0.8 / Math.Sqrt(2));
        var prefix = string.Join('/', segments.Take(3));
        var suffix = string.Join('/', segments.Skip(3));
        return $"https://{uri.Host}/{prefix}/c_fit,w_{safeBoxSize},h_{safeBoxSize}/c_pad,w_{size},h_{size},g_center,b_white,f_png/{suffix}";
    }
}

public sealed record StorePwaManifest(
    string Name,
    string Id,
    [property: JsonPropertyName("start_url")] string StartUrl,
    [property: JsonPropertyName("scope")] string Scope,
    string Display,
    IReadOnlyCollection<StorePwaManifestIcon> Icons);

public sealed record StorePwaManifestIcon(string Src, string Sizes, string Type, string Purpose);
