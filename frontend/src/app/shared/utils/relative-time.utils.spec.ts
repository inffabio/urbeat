import { formatRelativeTime } from './relative-time.utils';

const NOW = new Date('2026-12-10T15:00:00.000Z');

function isoMinutesAgo(minutes: number): string {
  return new Date(NOW.getTime() - minutes * 60_000).toISOString();
}

describe('formatRelativeTime', () => {
  it('returns an empty string for a missing or invalid timestamp', () => {
    expect(formatRelativeTime(null, NOW)).toBe('');
    expect(formatRelativeTime(undefined, NOW)).toBe('');
    expect(formatRelativeTime('', NOW)).toBe('');
    expect(formatRelativeTime('not-a-date', NOW)).toBe('');
  });

  it('shows "agora" for anything under a minute, including future clock skew', () => {
    expect(formatRelativeTime(isoMinutesAgo(0), NOW)).toBe('agora');
    expect(formatRelativeTime(isoMinutesAgo(0.5), NOW)).toBe('agora');
    expect(formatRelativeTime(new Date(NOW.getTime() + 120_000).toISOString(), NOW)).toBe('agora');
  });

  it('counts whole minutes under an hour with correct singular and plural', () => {
    expect(formatRelativeTime(isoMinutesAgo(1), NOW)).toBe('há 1 minuto');
    expect(formatRelativeTime(isoMinutesAgo(5), NOW)).toBe('há 5 minutos');
    expect(formatRelativeTime(isoMinutesAgo(59), NOW)).toBe('há 59 minutos');
  });

  it('counts whole hours within the same São Paulo calendar day', () => {
    // NOW is 12:00 in São Paulo; 60 and 120 minutes ago are still today there.
    expect(formatRelativeTime(isoMinutesAgo(60), NOW)).toBe('há 1 hora');
    expect(formatRelativeTime(isoMinutesAgo(120), NOW)).toBe('há 2 horas');
  });

  it('shows "ontem" for anything from the previous São Paulo calendar day', () => {
    // 20:00 on 9 December in São Paulo, 16 hours before NOW.
    expect(formatRelativeTime('2026-12-09T23:00:00.000Z', NOW)).toBe('ontem');
    // 23:00 on 8 December in São Paulo, two calendar days before NOW.
    expect(formatRelativeTime('2026-12-09T02:00:00.000Z', NOW)).toBe('há 2 dias');
  });

  it('counts days between two and six, then switches to an absolute date', () => {
    expect(formatRelativeTime(isoMinutesAgo(2 * 24 * 60), NOW)).toBe('há 2 dias');
    expect(formatRelativeTime(isoMinutesAgo(6 * 24 * 60), NOW)).toBe('há 6 dias');
    expect(formatRelativeTime(isoMinutesAgo(8 * 24 * 60), NOW)).toBe('02/12/2026');
  });
});
