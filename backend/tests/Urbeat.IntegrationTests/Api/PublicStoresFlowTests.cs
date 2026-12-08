using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Urbeat.Domain.Entities;
using FluentAssertions;
using Urbeat.Application.DTOs;
using Urbeat.IntegrationTests.Infrastructure;
using Microsoft.Extensions.DependencyInjection;

namespace Urbeat.IntegrationTests.Api;

public sealed class PublicStoresFlowTests : IClassFixture<TestWebApplicationFactory>
{
    private readonly TestWebApplicationFactory _factory;

    public PublicStoresFlowTests(TestWebApplicationFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task PublicEndpoints_ShouldListAndGetStoreDetails()
    {
        var sellerClient = _factory.CreateClient(new() { AllowAutoRedirect = false });
        var (token, storeId) = await RegisterLoginAndCreateStoreAsync(sellerClient, "Pizza");
        sellerClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        await sellerClient.PutAsJsonAsync($"/api/stores/{storeId}/address", new UpdateStoreAddressRequestDto
        {
            Street = "Rua Publica",
            Number = "99",
            Neighborhood = "Centro",
            City = "Sao Paulo",
            State = "SP",
            ZipCode = "01001000"
        });

        await sellerClient.PutAsJsonAsync($"/api/stores/{storeId}/business-hours", new UpsertStoreBusinessHoursRequestDto
        {
            Items =
            [
                new StoreBusinessHourItemDto
                {
                    DayOfWeek = DayOfWeek.Monday,
                    Shifts =
                    [
                        new StoreBusinessHourShiftDto
                        {
                            StartTime = new TimeOnly(9, 0),
                            EndTime = new TimeOnly(18, 0)
                        }
                    ]
                }
            ]
        });

        var publicClient = _factory.CreateClient(new() { AllowAutoRedirect = false });

        var listResponse = await publicClient.GetAsync("/api/public/stores");
        listResponse.StatusCode.Should().Be(HttpStatusCode.OK);

        var listPayload = await listResponse.Content.ReadFromJsonAsync<List<StorePublicListItemDto>>();
        listPayload.Should().NotBeNull();
        listPayload!.Any(x => x.Id == storeId).Should().BeTrue();

        var detailsResponse = await publicClient.GetAsync($"/api/public/stores/{storeId}");
        detailsResponse.StatusCode.Should().Be(HttpStatusCode.OK);

        var detailsPayload = await detailsResponse.Content.ReadFromJsonAsync<StorePublicDetailsDto>();
        detailsPayload.Should().NotBeNull();
        detailsPayload!.Id.Should().Be(storeId);
        detailsPayload.Address.Should().NotBeNull();
        detailsPayload.BusinessHours.Should().HaveCount(1);

        var missingManifestResponse = await publicClient.GetAsync(
            "/api/public/stores/by-path/loja-inexistente/manifest.webmanifest");
        missingManifestResponse.StatusCode.Should().Be(HttpStatusCode.NotFound);

        var manifestResponse = await publicClient.GetAsync("/api/public/stores/by-path/loja-publica/manifest.webmanifest");
        manifestResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        manifestResponse.Content.Headers.ContentType!.MediaType.Should().Be("application/manifest+json");
        using var manifest = System.Text.Json.JsonDocument.Parse(await manifestResponse.Content.ReadAsStringAsync());
        manifest.RootElement.GetProperty("name").GetString().Should().Be("Loja Publica");
        manifest.RootElement.GetProperty("id").GetString().Should().Be($"/pwa/store/{storeId}");
        manifest.RootElement.GetProperty("start_url").GetString().Should().Be("/loja-publica/");
        manifest.RootElement.GetProperty("scope").GetString().Should().Be("/loja-publica/");
        manifest.RootElement.GetProperty("display").GetString().Should().Be("standalone");
        manifest.RootElement.TryGetProperty("start_url", out _).Should().BeTrue();
        manifest.RootElement.TryGetProperty("startUrl", out _).Should().BeFalse();
        manifest.RootElement.GetProperty("icons").GetArrayLength().Should().Be(2);
        manifest.RootElement.GetProperty("icons")[0].GetProperty("src").GetString()
            .Should().Be("/assets/images/icon-maskable-192.png");
        manifestResponse.Headers.CacheControl!.MustRevalidate.Should().BeTrue();
        manifestResponse.Headers.ETag.Should().NotBeNull();

        var revalidatedRequest = new HttpRequestMessage(HttpMethod.Get,
            "/api/public/stores/by-path/loja-publica/manifest.webmanifest");
        revalidatedRequest.Headers.IfNoneMatch.Add(manifestResponse.Headers.ETag!);
        var revalidatedResponse = await publicClient.SendAsync(revalidatedRequest);
        revalidatedResponse.StatusCode.Should().Be(HttpStatusCode.NotModified);
    }

    [Fact]
    public async Task StoreManifest_ShouldReturnNotFound_WhenStoreIsSubscriptionBlocked()
    {
        var sellerClient = _factory.CreateClient(new() { AllowAutoRedirect = false });
        var slug = $"loja-bloqueada-{Guid.NewGuid():N}";
        var (_, storeId) = await RegisterLoginAndCreateStoreAsync(sellerClient, "Pizza", slug);

        using (var scope = _factory.Services.CreateScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<Urbeat.Infrastructure.Persistence.ApplicationDbContext>();
            var store = await dbContext.Stores.FindAsync(storeId);
            store.Should().NotBeNull();
            store!.IsSubscriptionBlocked = true;
            await dbContext.SaveChangesAsync();
        }

        var response = await _factory.CreateClient().GetAsync(
            $"/api/public/stores/by-path/{slug}/manifest.webmanifest");
        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    private async Task<(string AccessToken, Guid StoreId)> RegisterLoginAndCreateStoreAsync(
        HttpClient client, string cuisineType, string storeSlug = "loja-publica")
    {
        var email = $"store.public.{Guid.NewGuid():N}@urbeat.local";
        const string password = "SenhaForte123";

        await client.PostAsJsonAsync("/api/auth/register/seller", new RegisterUserRequestDto
        {
            PlanId = await _factory.GetDefaultPlanIdAsync(),
            BillingPeriod = SubscriptionBillingPeriod.Monthly,
            FullName = "Seller Public",
            Email = email,
            Password = password,
            PhoneNumber = "11983332222"
        });
        await _factory.ConfirmEmailAsync(email);

        var loginResponse = await client.PostAsJsonAsync("/api/auth/login/seller", new LoginRequestDto
        {
            Email = email,
            Password = password
        });

        var token = await loginResponse.Content.ReadFromJsonAsync<AuthTokenResponseDto>();
        var accessToken = token!.AccessToken;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);

        var createStoreResponse = await client.PostAsJsonAsync("/api/stores", new CreateStoreRequestDto
        {
            Name = "Loja Publica",
            Slug = storeSlug,
            PhoneNumber = "11989998888",
            CuisineType = cuisineType,
            MaxDeliveryRadiusKm = 5,
        });

        var store = await createStoreResponse.Content.ReadFromJsonAsync<StoreResponseDto>();
        return (accessToken, store!.Id);
    }
}
