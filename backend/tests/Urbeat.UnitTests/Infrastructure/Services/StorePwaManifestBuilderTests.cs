using FluentAssertions;
using Urbeat.Application.DTOs;
using Urbeat.WebApi.Controllers;

namespace Urbeat.UnitTests.Infrastructure.Services;

public sealed class StorePwaManifestBuilderTests
{
    [Theory]
    [InlineData("https://res.cloudinary.com/urbeat/image/upload/v1712345678/stores/loja/logo.png", 512, "https://res.cloudinary.com/urbeat/image/upload/c_fit,w_289,h_289/c_pad,w_512,h_512,g_center,b_white,f_png/v1712345678/stores/loja/logo.png")]
    [InlineData("https://res.cloudinary.com/urbeat/image/upload/stores/loja/logo.webp", 512, "https://res.cloudinary.com/urbeat/image/upload/c_fit,w_289,h_289/c_pad,w_512,h_512,g_center,b_white,f_png/stores/loja/logo.webp")]
    [InlineData("https://res.cloudinary.com/urbeat/image/upload/stores/loja/logo.webp", 192, "https://res.cloudinary.com/urbeat/image/upload/c_fit,w_108,h_108/c_pad,w_192,h_192,g_center,b_white,f_png/stores/loja/logo.webp")]
    public void TryBuildCloudinaryDeliveryUrl_ShouldCreatePaddedPngUrlForSupportedAsset(string source, int size, string expected)
    {
        StorePwaManifestBuilder.TryBuildCloudinaryDeliveryUrl(source, "urbeat", size).Should().Be(expected);
    }

    [Theory]
    [InlineData("http://res.cloudinary.com/urbeat/image/upload/v1/stores/logo.png")]
    [InlineData("https://example.com/urbeat/image/upload/v1/stores/logo.png")]
    [InlineData("https://res.cloudinary.com/other/image/upload/v1/stores/logo.png")]
    [InlineData("https://res.cloudinary.com/urbeat/image/upload/v1/stores/logo.svg")]
    [InlineData("https://res.cloudinary.com/urbeat/image/upload/v1/stores/logo.png?redirect=https://evil.test")]
    [InlineData("https://res.cloudinary.com/urbeat/image/upload/v1/stores/%2e%2e/logo.png")]
    [InlineData("https://user@res.cloudinary.com/urbeat/image/upload/v1/stores/logo.png")]
    public void TryBuildCloudinaryDeliveryUrl_ShouldRejectUntrustedOrUnsupportedUrls(string source)
    {
        StorePwaManifestBuilder.TryBuildCloudinaryDeliveryUrl(source, "urbeat", 512).Should().BeNull();
    }

    [Theory]
    [InlineData(192, 108)]
    [InlineData(512, 289)]
    public void TryBuildCloudinaryDeliveryUrl_ShouldFitLogoInsideMaskableSafeCircle(int size, int safeBoxSize)
    {
        var source = "https://res.cloudinary.com/urbeat/image/upload/stores/loja/logo.png";

        var deliveryUrl = StorePwaManifestBuilder.TryBuildCloudinaryDeliveryUrl(source, "urbeat", size);

        deliveryUrl.Should().Contain($"c_fit,w_{safeBoxSize},h_{safeBoxSize}/c_pad,w_{size},h_{size}");
        (Math.Sqrt(2) * safeBoxSize).Should().BeLessThanOrEqualTo(0.8 * size);
    }

    [Fact]
    public void Build_ShouldUseDimensionSpecificCloudinaryIconsWithoutChangingPersistedLogo()
    {
        const string logoUrl = "https://res.cloudinary.com/urbeat/image/upload/v1/stores/loja/logo.png";
        var store = new StorePublicDetailsDto
        {
            Id = Guid.Parse("1183b423-f439-470a-902e-3762dd010089"),
            Name = "Loja Teste",
            Slug = "loja-teste",
            LogoUrl = logoUrl
        };

        var manifest = StorePwaManifestBuilder.Build(store, "urbeat");

        manifest.Icons.Select(icon => icon.Src).Should().Equal(
            "https://res.cloudinary.com/urbeat/image/upload/c_fit,w_108,h_108/c_pad,w_192,h_192,g_center,b_white,f_png/v1/stores/loja/logo.png",
            "https://res.cloudinary.com/urbeat/image/upload/c_fit,w_289,h_289/c_pad,w_512,h_512,g_center,b_white,f_png/v1/stores/loja/logo.png");
        manifest.Icons.Select(icon => icon.Sizes).Should().Equal("192x192", "512x512");
        manifest.Display.Should().Be("standalone");
        store.LogoUrl.Should().Be(logoUrl);
    }

    [Fact]
    public void Build_ShouldUseLocalMaskableIconsAndKeepStorePathsCanonical_WhenLogoIsNotTrustedCloudinary()
    {
        var store = new StorePublicDetailsDto
        {
            Id = Guid.Parse("1183b423-f439-470a-902e-3762dd010089"),
            Name = "Loja Teste",
            Slug = "loja-teste",
            LogoUrl = "https://example.com/logo.png"
        };

        var manifest = StorePwaManifestBuilder.Build(store, "urbeat");

        manifest.Id.Should().Be("/pwa/store/1183b423-f439-470a-902e-3762dd010089");
        manifest.StartUrl.Should().Be("/loja-teste/");
        manifest.Scope.Should().Be("/loja-teste/");
        manifest.Icons.Select(icon => icon.Src).Should().Equal(
            "/assets/images/icon-maskable-192.png", "/assets/images/icon-maskable-512.png");
        store.LogoUrl.Should().Be("https://example.com/logo.png");
    }
}
