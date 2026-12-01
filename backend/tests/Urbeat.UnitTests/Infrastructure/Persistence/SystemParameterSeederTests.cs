using System.Globalization;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Urbeat.Application.SystemParameters;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.UnitTests.Infrastructure.Persistence;

/// <summary>
/// O seeder roda no startup de cada container sob advisory lock. O risco que estes testes
/// protegem é duplo: rodar várias vezes não pode duplicar a linha de validade do PIX nem
/// sobrescrever o valor que o operador já ajustou no dashboard.
/// </summary>
public sealed class SystemParameterSeederTests : IDisposable
{
    private const string PixKey = SystemParameterCatalog.MercadoPagoPixExpirationMinutesKey;

    private readonly ApplicationDbContext _db;

    public SystemParameterSeederTests()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-system-parameter-seeder-{Guid.NewGuid()}")
            .Options;
        _db = new ApplicationDbContext(options);
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task SeedAsync_ShouldCreateThePixExpirationRowOnAnExistingDatabaseWithoutIt()
    {
        await SeedExistingUploadRowAsync();

        await CreateSeeder(pixExpirationMinutes: 45).SeedAsync();

        var row = await _db.SystemParameters.SingleAsync(x => x.Key == PixKey);
        row.Value.Should().Be(
            "45",
            "o banco existente não é re-semeado inteiro; a linha nova é criada a partir do ambiente");
        row.Type.Should().Be(SystemParameterType.Int32);
        row.Group.Should().Be("Payment");
    }

    [Fact]
    public async Task SeedAsync_ShouldNeverOverwriteTheValueAdjustedInTheDashboard()
    {
        await SeedExistingUploadRowAsync();
        _db.SystemParameters.Add(new SystemParameter
        {
            Key = PixKey,
            Value = "120",
            Type = SystemParameterType.Int32,
            Group = "Payment"
        });
        await _db.SaveChangesAsync();

        await CreateSeeder(pixExpirationMinutes: 30).SeedAsync();
        await CreateSeeder(pixExpirationMinutes: 30).SeedAsync();

        var rows = await _db.SystemParameters.Where(x => x.Key == PixKey).ToListAsync();
        rows.Should().ContainSingle("rodar o seeder de novo não pode duplicar a chave");
        rows.Single().Value.Should().Be("120", "o valor do dashboard vence a variável de ambiente");
    }

    [Theory]
    [InlineData(10, "30")]
    [InlineData(99_999, "43200")]
    public async Task SeedAsync_ShouldClampAnOutOfRangeEnvironmentValue(int configured, string expected)
    {
        await SeedExistingUploadRowAsync();

        await CreateSeeder(pixExpirationMinutes: configured).SeedAsync();

        var row = await _db.SystemParameters.SingleAsync(x => x.Key == PixKey);
        row.Value.Should().Be(
            expected,
            "a linha semeada precisa nascer dentro da faixa que o gateway aceita");
    }

    [Fact]
    public async Task SeedAsync_ShouldSeedZero_WhenTheEnvironmentValueIsNotConfigured()
    {
        await SeedExistingUploadRowAsync();

        await CreateSeeder(pixExpirationMinutes: null).SeedAsync();

        var row = await _db.SystemParameters.SingleAsync(x => x.Key == PixKey);
        row.Value.Should().Be("0", "0 significa 'não enviar' e o gateway mantém o padrão de 24 h");
    }

    /// <summary>
    /// O seeder roda no startup de cada container: um env malformado (ex.: "30m") não pode
    /// abortar o boot. Cai no padrão do gateway e o dashboard segue como fonte da verdade.
    /// </summary>
    [Fact]
    public async Task SeedAsync_ShouldSeedZero_WhenTheEnvironmentValueIsNotAnInteger()
    {
        await SeedExistingUploadRowAsync();

        await CreateSeederFromRawValue("30m").SeedAsync();

        var row = await _db.SystemParameters.SingleAsync(x => x.Key == PixKey);
        row.Value.Should().Be("0");
    }

    [Fact]
    public async Task SeedAsync_ShouldIncludeThePixExpirationOnAnEmptyDatabase()
    {
        await CreateSeeder(pixExpirationMinutes: 60).SeedAsync();

        var row = await _db.SystemParameters.SingleAsync(x => x.Key == PixKey);
        row.Value.Should().Be("60");
    }

    private async Task SeedExistingUploadRowAsync()
    {
        _db.SystemParameters.Add(new SystemParameter
        {
            Key = "Upload.AllowedExtensions",
            Value = ".avif,.jpg,.jpeg,.png,.svg,.webp",
            Type = SystemParameterType.Json,
            Group = "Upload"
        });
        await _db.SaveChangesAsync();
    }

    private SystemParameterSeeder CreateSeeder(int? pixExpirationMinutes)
        => CreateSeederFromRawValue(
            pixExpirationMinutes?.ToString(CultureInfo.InvariantCulture));

    private SystemParameterSeeder CreateSeederFromRawValue(string? pixExpirationMinutes)
    {
        var values = pixExpirationMinutes is null
            ? new Dictionary<string, string?>()
            : new Dictionary<string, string?>
            {
                ["MercadoPago:PixExpirationMinutes"] = pixExpirationMinutes
            };

        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(values)
            .Build();

        return new SystemParameterSeeder(
            _db,
            configuration,
            NullLogger<SystemParameterSeeder>.Instance);
    }
}
