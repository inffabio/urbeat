using FluentAssertions;
using Urbeat.Infrastructure.Services.Payments;

namespace Urbeat.UnitTests.Infrastructure.Services.Payments;

/// <summary>
/// Contrato da validade do PIX com a Orders API: o gateway aceita de 30 minutos a 30 dias em
/// <c>expiration_time</c> (duração ISO 8601). O mesmo valor resolvido aqui é enviado ao gateway e
/// usado no fallback local de vencimento, então a faixa e a formatação são o que impedem a cobrança
/// de ser recusada ou de liberar nova tentativa cedo demais.
/// </summary>
public sealed class PixExpirationPolicyTests
{
    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(-60)]
    public void Resolve_ShouldTreatZeroOrNegativeAsUnset(int configuredMinutes)
    {
        var resolution = PixExpirationPolicy.Resolve(configuredMinutes);

        resolution.SendMinutes.Should().BeNull("sem configuração nada é enviado ao gateway");
        resolution.FallbackMinutes.Should().Be(PixExpirationPolicy.GatewayDefaultMinutes,
            "o fallback local acompanha o padrão de 24 h do gateway");
        resolution.WasClamped.Should().BeFalse();
    }

    [Theory]
    [InlineData(30)]
    [InlineData(60)]
    [InlineData(1440)]
    [InlineData(43200)]
    public void Resolve_ShouldKeepValuesInsideTheGatewayRange(int configuredMinutes)
    {
        var resolution = PixExpirationPolicy.Resolve(configuredMinutes);

        resolution.SendMinutes.Should().Be(configuredMinutes);
        resolution.FallbackMinutes.Should().Be(configuredMinutes);
        resolution.WasClamped.Should().BeFalse();
    }

    [Fact]
    public void Resolve_ShouldClampBelowGatewayMinimum()
    {
        var resolution = PixExpirationPolicy.Resolve(10);

        resolution.SendMinutes.Should().Be(30, "PT10M faria o gateway recusar a order inteira");
        resolution.FallbackMinutes.Should().Be(30);
        resolution.WasClamped.Should().BeTrue();
    }

    [Fact]
    public void Resolve_ShouldClampAboveGatewayMaximum()
    {
        var resolution = PixExpirationPolicy.Resolve(43201);

        resolution.SendMinutes.Should().Be(43200);
        resolution.FallbackMinutes.Should().Be(43200);
        resolution.WasClamped.Should().BeTrue();
    }

    [Theory]
    [InlineData(30, "PT30M")]
    [InlineData(45, "PT45M")]
    [InlineData(60, "PT1H")]
    [InlineData(90, "PT1H30M")]
    [InlineData(1440, "PT24H")]
    [InlineData(43200, "PT720H")]
    public void ToIso8601Duration_ShouldFormatDurations(int totalMinutes, string expected)
    {
        PixExpirationPolicy.ToIso8601Duration(totalMinutes).Should().Be(expected);
    }
}
