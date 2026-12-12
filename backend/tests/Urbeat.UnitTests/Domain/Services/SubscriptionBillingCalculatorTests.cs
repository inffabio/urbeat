using FluentAssertions;
using Urbeat.Domain.Services;

namespace Urbeat.UnitTests.Domain.Services;

public sealed class SubscriptionBillingCalculatorTests
{
    [Theory]
    [InlineData("2026-12-05", 10, "2026-12-10")]
    [InlineData("2026-12-10", 10, "2026-12-10")]
    [InlineData("2026-12-11", 10, "2027-01-10")]
    [InlineData("2026-12-11", 1, "2027-01-01")]
    [InlineData("2026-12-31", 28, "2027-01-28")]
    public void CalculateDueDayLocalDate_ShouldReturnTheNextOccurrenceOfThePreferredDay(
        string today, int preferredDueDay, string expected)
    {
        var result = SubscriptionBillingCalculator.CalculateDueDayLocalDate(
            DateOnly.Parse(today), preferredDueDay);

        result.Should().Be(DateOnly.Parse(expected));
    }

    [Theory]
    [InlineData("2027-01-20T15:00:00Z", 10, "2027-01-10T03:00:00Z")]
    [InlineData("2027-01-20T15:00:00Z", 20, "2027-01-20T03:00:00Z")]
    [InlineData("2027-01-05T15:00:00Z", 28, "2027-01-28T03:00:00Z")]
    public void ApplyPreferredDueDay_ShouldPlaceTheDueDateOnThePreferredDayOfTheSameLocalMonth(
        string referenceUtc, int preferredDueDay, string expectedUtc)
    {
        var result = SubscriptionBillingCalculator.ApplyPreferredDueDay(
            DateTime.Parse(referenceUtc, null, System.Globalization.DateTimeStyles.RoundtripKind),
            preferredDueDay);

        result.Should().Be(DateTime.Parse(expectedUtc, null, System.Globalization.DateTimeStyles.RoundtripKind));
    }
}
