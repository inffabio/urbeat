using FluentAssertions;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;

namespace Urbeat.UnitTests.Domain;

public sealed class StoreOpeningHoursCalculatorTests
{
    [Fact]
    public void Calculate_ShouldBeOpen_WhenCurrentTimeIsInsideCurrentDayShift()
    {
        var now = new DateTimeOffset(2026, 7, 28, 22, 0, 0, TimeSpan.Zero);
        var hours = new[]
        {
            CreateHour(DayOfWeek.Tuesday, true, new TimeOnly(18, 0), new TimeOnly(23, 0))
        };

        var result = StoreOpeningHoursCalculator.Calculate(true, hours, now);

        result.IsOpenNow.Should().BeTrue();
        result.ClosedMessage.Should().BeNull();
        result.NextStatusChangeAtUtc.Should().Be(new DateTimeOffset(2026, 7, 29, 2, 0, 0, TimeSpan.Zero));
    }

    [Fact]
    public void Calculate_ShouldReturnNextOpeningMessage_WhenStoreIsClosedBeforeShift()
    {
        var now = new DateTimeOffset(2026, 7, 28, 15, 0, 0, TimeSpan.Zero);
        var hours = new[]
        {
            CreateHour(DayOfWeek.Tuesday, true, new TimeOnly(18, 0), new TimeOnly(23, 0))
        };

        var result = StoreOpeningHoursCalculator.Calculate(true, hours, now);

        result.IsOpenNow.Should().BeFalse();
        result.ClosedMessage.Should().Be("A loja só estará aberta Terça às 18:00.");
        result.NextStatusChangeAtUtc.Should().Be(new DateTimeOffset(2026, 7, 28, 21, 0, 0, TimeSpan.Zero));
    }

    [Fact]
    public void Calculate_ShouldBeOpen_WhenCurrentTimeIsInsidePreviousDayOvernightShift()
    {
        var now = new DateTimeOffset(2026, 7, 29, 4, 30, 0, TimeSpan.Zero);
        var hours = new[]
        {
            CreateHour(DayOfWeek.Tuesday, true, new TimeOnly(22, 0), new TimeOnly(2, 0))
        };

        var result = StoreOpeningHoursCalculator.Calculate(true, hours, now);

        result.IsOpenNow.Should().BeTrue();
        result.NextStatusChangeAtUtc.Should().Be(new DateTimeOffset(2026, 7, 29, 5, 0, 0, TimeSpan.Zero));
    }

    [Fact]
    public void Calculate_ShouldRemainClosed_WhenManualStoreStatusIsClosed()
    {
        var now = new DateTimeOffset(2026, 7, 28, 22, 0, 0, TimeSpan.Zero);
        var hours = new[]
        {
            CreateHour(DayOfWeek.Tuesday, true, new TimeOnly(18, 0), new TimeOnly(23, 0))
        };

        var result = StoreOpeningHoursCalculator.Calculate(false, hours, now);

        result.IsOpenNow.Should().BeFalse();
        result.ClosedMessage.Should().Be("A loja está fechada no momento.");
    }

    [Theory]
    [InlineData(DayOfWeek.Monday, 7, 8)]
    [InlineData(DayOfWeek.Tuesday, 8, 9)]
    [InlineData(DayOfWeek.Wednesday, 9, 10)]
    [InlineData(DayOfWeek.Thursday, 10, 11)]
    [InlineData(DayOfWeek.Friday, 11, 12)]
    [InlineData(DayOfWeek.Saturday, 12, 13)]
    [InlineData(DayOfWeek.Sunday, 13, 14)]
    public void Calculate_ShouldHonorTheBreakAndFinalShiftOnEveryLocalDay(DayOfWeek day, int dayOfMonth, int nextDayOfMonth)
    {
        var hours = Enum.GetValues<DayOfWeek>().Select(weekday => new StoreBusinessHour
        {
            DayOfWeek = weekday,
            IsOpen = true,
            // Entries need not be stored in chronological order.
            Shifts =
            [
                new() { StartTime = new TimeOnly(14, 0), EndTime = new TimeOnly(23, 0) },
                new() { StartTime = new TimeOnly(9, 0), EndTime = new TimeOnly(13, 0) }
            ]
        }).ToArray();
        var morningEnd = new DateTimeOffset(2026, 12, dayOfMonth, 16, 0, 0, TimeSpan.Zero);
        var lastStart = new DateTimeOffset(2026, 12, dayOfMonth, 17, 0, 0, TimeSpan.Zero);
        var lastEnd = new DateTimeOffset(2026, 12, nextDayOfMonth, 2, 0, 0, TimeSpan.Zero);
        var nextMorning = new DateTimeOffset(2026, 12, nextDayOfMonth, 12, 0, 0, TimeSpan.Zero);
        SaoPauloCalendar.GetLocalDate(lastEnd).DayOfWeek.Should().Be(day);

        AssertStatus(morningEnd.AddSeconds(-1), true, morningEnd);
        AssertStatus(morningEnd, false, lastStart);
        AssertStatus(lastStart.AddSeconds(-1), false, lastStart);
        AssertStatus(lastStart, true, lastEnd);
        AssertStatus(lastEnd.AddSeconds(-1), true, lastEnd);
        AssertStatus(lastEnd, false, nextMorning);

        void AssertStatus(DateTimeOffset now, bool expectedOpen, DateTimeOffset expectedTransition)
        {
            var result = StoreOpeningHoursCalculator.Calculate(true, hours, now);
            result.IsOpenNow.Should().Be(expectedOpen, "the schedule is evaluated at {0:O}", now);
            result.NextStatusChangeAtUtc.Should().Be(expectedTransition);
            result.NextOpeningAt.Should().Be(expectedOpen ? null : expectedTransition);
        }
    }

    /// <summary>
    /// Jornada real da Cafeteria AI: segunda a sábado, 09:00–13:00 e 14:00–00:00, domingo
    /// fechado. O último turno termina à meia-noite, não no início do dia: às 17:35 de sexta a
    /// loja está aberta e vira fechada só às 00:00 de sábado (03:00 UTC).
    /// </summary>
    [Fact]
    public void Calculate_ShouldKeepTheStoreOpenUntilMidnight_OnTheLastShiftOfTheDay()
    {
        var hours = Enum.GetValues<DayOfWeek>().Select(weekday => new StoreBusinessHour
        {
            DayOfWeek = weekday,
            IsOpen = weekday != DayOfWeek.Sunday,
            Shifts =
            [
                new() { StartTime = new TimeOnly(14, 0), EndTime = new TimeOnly(0, 0) },
                new() { StartTime = new TimeOnly(9, 0), EndTime = new TimeOnly(13, 0) }
            ]
        }).ToArray();
        var fridayEvening = new DateTimeOffset(2026, 12, 4, 20, 35, 0, TimeSpan.Zero);
        var saturdayMidnight = new DateTimeOffset(2026, 12, 5, 3, 0, 0, TimeSpan.Zero);
        SaoPauloCalendar.GetLocalDate(fridayEvening).Should().Be(new DateOnly(2026, 12, 4));

        var duringLastShift = StoreOpeningHoursCalculator.Calculate(true, hours, fridayEvening);
        duringLastShift.IsOpenNow.Should().BeTrue();
        duringLastShift.NextStatusChangeAtUtc.Should().Be(saturdayMidnight);

        var lastMinute = StoreOpeningHoursCalculator.Calculate(true, hours, saturdayMidnight.AddSeconds(-1));
        lastMinute.IsOpenNow.Should().BeTrue();
        lastMinute.NextStatusChangeAtUtc.Should().Be(saturdayMidnight);

        var afterMidnight = StoreOpeningHoursCalculator.Calculate(true, hours, saturdayMidnight);
        afterMidnight.IsOpenNow.Should().BeFalse();
        afterMidnight.NextOpeningAt.Should().Be(new DateTimeOffset(2026, 12, 5, 12, 0, 0, TimeSpan.Zero));
    }

    [Fact]
    public void Calculate_ShouldFinishSaturdayOvernightShiftAndSkipClosedSunday()
    {
        var hours = new[]
        {
            CreateHour(DayOfWeek.Saturday, true, new TimeOnly(22, 0), new TimeOnly(2, 0)),
            CreateHour(DayOfWeek.Sunday, false, new TimeOnly(9, 0), new TimeOnly(23, 0)),
            CreateHour(DayOfWeek.Monday, true, new TimeOnly(9, 0), new TimeOnly(13, 0))
        };
        var end = new DateTimeOffset(2026, 12, 13, 5, 0, 0, TimeSpan.Zero);
        var mondayOpening = new DateTimeOffset(2026, 12, 14, 12, 0, 0, TimeSpan.Zero);

        var before = StoreOpeningHoursCalculator.Calculate(true, hours, end.AddSeconds(-1));
        before.IsOpenNow.Should().BeTrue();
        before.NextStatusChangeAtUtc.Should().Be(end);

        var after = StoreOpeningHoursCalculator.Calculate(true, hours, end);
        after.IsOpenNow.Should().BeFalse();
        after.NextOpeningAt.Should().Be(mondayOpening);
        after.NextStatusChangeAtUtc.Should().Be(mondayOpening);
    }

    [Fact]
    public void GetSaoPauloDate_ShouldStayOnPreviousDay_BeforeSaoPauloMidnight()
    {
        // 02:30 UTC is 23:30 on the previous day in Sao Paulo (UTC-3).
        var utcNow = new DateTimeOffset(2026, 1, 2, 2, 30, 0, TimeSpan.Zero);

        StoreOpeningHoursCalculator.GetSaoPauloDate(utcNow).Should().Be(new DateOnly(2026, 1, 1));
    }

    [Fact]
    public void GetSaoPauloDate_ShouldRollToNextDay_AtSaoPauloMidnight()
    {
        // 03:00 UTC is exactly midnight in Sao Paulo (UTC-3), starting the new local day.
        var utcNow = new DateTimeOffset(2026, 1, 2, 3, 0, 0, TimeSpan.Zero);

        StoreOpeningHoursCalculator.GetSaoPauloDate(utcNow).Should().Be(new DateOnly(2026, 1, 2));
    }

    [Fact]
    public void GetSaoPauloDate_ShouldNormalizeInputOffsetToUtc()
    {
        // 03:00 at +03:00 equals 00:00 UTC, which is still 21:00 of the previous day in Sao Paulo.
        var offsetNow = new DateTimeOffset(2026, 1, 2, 3, 0, 0, TimeSpan.FromHours(3));

        StoreOpeningHoursCalculator.GetSaoPauloDate(offsetNow).Should().Be(new DateOnly(2026, 1, 1));
    }

    private static StoreBusinessHour CreateHour(DayOfWeek day, bool isOpen, TimeOnly start, TimeOnly end)
    {
        return new StoreBusinessHour
        {
            DayOfWeek = day,
            IsOpen = isOpen,
            Shifts =
            [
                new StoreBusinessHourShift
                {
                    StartTime = start,
                    EndTime = end
                }
            ]
        };
    }
}
