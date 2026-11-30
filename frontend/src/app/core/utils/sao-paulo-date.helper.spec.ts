import { formatSaoPauloDate, formatSaoPauloDateTime, formatSaoPauloTime, saoPauloPeriodRange, saoPauloTodayEndExclusive } from './sao-paulo-date.helper';
import {
  analyticsDaysInMonth,
  analyticsMaxWeekBlock,
  analyticsWeekBlockEndIso,
  analyticsWeekBlockForDay,
  analyticsWeekBlockLabel,
  analyticsWeekBlockStartIso,
  formatSaoPauloIsoDate,
  saoPauloFormatter,
  saoPauloTodayIso,
  saoPauloTodayLongLabel,
  saoPauloYear,
} from './sao-paulo-date.helper';

describe('sao-paulo-date.helper', () => {
  it('formats UTC time using the Sao Paulo timezone', () => {
    expect(formatSaoPauloTime('2026-07-29T03:30:00.000Z')).toBe('00:30');
  });

  it('formats UTC date using the Sao Paulo timezone', () => {
    expect(formatSaoPauloDate('2026-07-29T02:30:00.000Z')).toBe('28/07/2026');
  });

  it('formats UTC date time using the Sao Paulo timezone', () => {
    expect(formatSaoPauloDateTime('2026-07-29T03:30:00.000Z')).toContain('29/07/2026');
    expect(formatSaoPauloDateTime('2026-07-29T03:30:00.000Z')).toContain('00:30');
  });

  it('returns Sao Paulo day boundaries converted to UTC', () => {
    const range = saoPauloPeriodRange('today', new Date('2026-07-29T12:00:00.000Z'));

    expect(range).toEqual({
      startDateUtc: '2026-07-29T03:00:00.000Z',
      endDateUtc: '2026-07-29T12:00:00.000Z',
    });
  });

  it('returns an empty string for invalid date input', () => {
    expect(formatSaoPauloTime('invalid')).toBe('');
    expect(formatSaoPauloDate('not-a-date')).toBe('');
    expect(formatSaoPauloDateTime('')).toBe('');
  });

  it('pins a caller formatter to São Paulo even when the options say nothing about the zone', () => {
    // 02:00 UTC on 30/11 is still 29/11 in São Paulo; a device in UTC would render the 30th.
    const formatted = saoPauloFormatter({ dateStyle: 'short', timeStyle: 'short' })
      .format(new Date('2026-11-30T02:00:00.000Z'));

    expect(formatted).toContain('29/11/2026');
    expect(formatted).toContain('23:00');
  });

  it('let the zone win over a timeZone the caller tries to pass', () => {
    // Merging the business zone last is what keeps "always São Paulo" true at every call site.
    const formatted = saoPauloFormatter({ timeStyle: 'short', timeZone: 'UTC' })
      .format(new Date('2026-11-30T02:00:00.000Z'));

    expect(formatted).toContain('23:00');
  });

  it('reads pre-2019 instants at the real offset instead of a fixed -3h', () => {
    // January 2018 was inside daylight saving time in São Paulo (UTC-2): 12:00 UTC was 10:00 local.
    expect(saoPauloFormatter({ timeStyle: 'short' }).format(new Date('2018-01-15T12:00:00.000Z')))
      .toContain('10:00');
  });

  it('labels today in São Paulo, not in the device zone', () => {
    expect(saoPauloTodayLongLabel(new Date('2026-11-30T02:00:00.000Z'))).toBe('29 de novembro');
    expect(saoPauloTodayLongLabel(new Date('invalid'))).toBe('');
  });

  it('reports the São Paulo civil year across the New Year boundary', () => {
    // At 23:30 on 31/12 in São Paulo a UTC device already reads 01/01/2027.
    expect(saoPauloYear(new Date('2027-01-01T02:30:00.000Z'))).toBe(2026);
    expect(saoPauloYear(new Date('2027-01-01T03:30:00.000Z'))).toBe(2027);
    expect(saoPauloYear(new Date('invalid'))).toBeNaN();
  });

  it('returns an empty range for an invalid now date', () => {
    expect(saoPauloPeriodRange('today', new Date('invalid'))).toEqual({});
  });

  it('returns the local Sao Paulo ISO date', () => {
    expect(saoPauloTodayIso(new Date('2026-10-29T02:30:00.000Z'))).toBe('2026-10-28');
    expect(saoPauloTodayIso(new Date('2026-10-29T12:00:00.000Z'))).toBe('2026-10-29');
  });

  it('uses the current instant when no date is provided', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-10-29T02:30:00.000Z'));

    expect(saoPauloTodayIso()).toBe('2026-10-28');

    jest.useRealTimers();
  });

  it('computes the exclusive end of the current local day at the next local midnight', () => {
    expect(saoPauloTodayEndExclusive(new Date('2026-10-29T02:30:00.000Z')))
      .toBe('2026-10-29T03:00:00.000Z');
    expect(saoPauloTodayEndExclusive(new Date('2026-10-29T12:00:00.000Z')))
      .toBe('2026-10-30T03:00:00.000Z');
    expect(saoPauloTodayEndExclusive(new Date('invalid'))).toBe('');
  });

  it('uses the zone offset of the day instead of a fixed -3h — São Paulo had DST until 2019', () => {
    // 15/12/2018 was inside daylight saving time: local midnight is 02:00 UTC, not 03:00.
    expect(saoPauloPeriodRange('today', new Date('2018-12-15T12:00:00.000Z')))
      .toEqual({ startDateUtc: '2018-12-15T02:00:00.000Z', endDateUtc: '2018-12-15T12:00:00.000Z' });
    expect(saoPauloTodayEndExclusive(new Date('2018-12-15T12:00:00.000Z')))
      .toBe('2018-12-16T02:00:00.000Z');
    // One day earlier, the same instants would be off by an hour under a fixed offset.
    expect(saoPauloTodayEndExclusive(new Date('2018-12-14T12:00:00.000Z')))
      .toBe('2018-12-15T02:00:00.000Z');
  });

  it('starts the day at the first instant that exists when midnight is skipped', () => {
    // Daylight saving time began at 00:00 on 04/11/2018, so that day began at 01:00 local (03:00 UTC).
    expect(saoPauloPeriodRange('today', new Date('2018-11-04T12:00:00.000Z')).startDateUtc)
      .toBe('2018-11-04T03:00:00.000Z');
  });

  it('takes the earliest instant when the clock falls back through midnight', () => {
    // DST ended at 00:00 on 17/02/2019: local time ran 23:59:59 (-2) → 23:00:00 (-3), so the
    // repeated hour belongs to 16/02 and that day has 25 hours. 17/02 still starts at 03:00 UTC.
    expect(saoPauloTodayEndExclusive(new Date('2019-02-16T12:00:00.000Z')))
      .toBe('2019-02-17T03:00:00.000Z');
    expect(saoPauloPeriodRange('today', new Date('2019-02-17T12:00:00.000Z')).startDateUtc)
      .toBe('2019-02-17T03:00:00.000Z');
  });

  it('walks back whole local days for the week and month ranges', () => {
    expect(saoPauloPeriodRange('week', new Date('2026-07-29T12:00:00.000Z')).startDateUtc)
      .toBe('2026-07-23T03:00:00.000Z');
    expect(saoPauloPeriodRange('month', new Date('2026-07-29T12:00:00.000Z')).startDateUtc)
      .toBe('2026-06-30T03:00:00.000Z');
  });

  it('formats a civil ISO date without shifting the day', () => {
    expect(formatSaoPauloIsoDate('2026-10-29')).toBe('29/10/2026');
    expect(formatSaoPauloIsoDate('invalid')).toBe('');
  });

  it('calculates days in month and maximum week block', () => {
    expect(analyticsDaysInMonth(2026, 2)).toBe(28);
    expect(analyticsDaysInMonth(2028, 2)).toBe(29);
    expect(analyticsMaxWeekBlock(2026, 2)).toBe(4);
    expect(analyticsMaxWeekBlock(2028, 2)).toBe(5);
    expect(analyticsMaxWeekBlock(2026, 10)).toBe(5);
  });

  it('calculates the week block that contains a day', () => {
    expect(analyticsWeekBlockForDay(2026, 10, 29)).toBe(5);
    expect(analyticsWeekBlockForDay(2026, 10, 7)).toBe(1);
    expect(analyticsWeekBlockForDay(2026, 2, 28)).toBe(4);
  });

  it('calculates week block start and end ISO dates', () => {
    expect(analyticsWeekBlockStartIso('2026-10-29', 5)).toBe('2026-10-29');
    expect(analyticsWeekBlockEndIso('2026-10-29', 5)).toBe('2026-10-31');
    expect(analyticsWeekBlockStartIso('2026-10-29', 1)).toBe('2026-10-01');
    expect(analyticsWeekBlockEndIso('2026-10-29', 1)).toBe('2026-10-07');
  });

  it('labels a week block with its day range and month', () => {
    expect(analyticsWeekBlockLabel(5, 2026, 10)).toContain('29');
    expect(analyticsWeekBlockLabel(5, 2026, 10)).toContain('31');
    expect(analyticsWeekBlockLabel(5, 2026, 10)).toContain('outubro');
  });
});
