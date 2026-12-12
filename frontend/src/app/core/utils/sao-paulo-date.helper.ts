export type DashboardPeriod = 'all' | 'today' | 'week' | 'month';

const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo';

// Built once: resolving a day boundary formats ~17 instants, and constructing an
// Intl.DateTimeFormat each time is by far the expensive part of it.
const SAO_PAULO_DAY_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: SAO_PAULO_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function formatSaoPauloTime(value: string | Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: SAO_PAULO_TIME_ZONE,
  });
}

export function formatSaoPauloDate(value: string | Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('pt-BR', {
    timeZone: SAO_PAULO_TIME_ZONE,
  });
}

export function formatSaoPauloDateTime(value: string | Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('pt-BR', {
    timeZone: SAO_PAULO_TIME_ZONE,
  });
}

/**
 * A pt-BR formatter pinned to the business zone, for the screens that need a shape the three
 * formatters above do not produce (date + time without seconds, for example). The zone is merged
 * last on purpose: a caller can pass any option except the one that decides whose clock is shown.
 */
export function saoPauloFormatter(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: SAO_PAULO_TIME_ZONE });
}

const SAO_PAULO_DAY_MONTH_FORMAT = new Intl.DateTimeFormat('pt-BR', {
  timeZone: SAO_PAULO_TIME_ZONE,
  day: 'numeric',
  month: 'long',
});

const SAO_PAULO_YEAR_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: SAO_PAULO_TIME_ZONE,
  year: 'numeric',
});

/**
 * The "30 de novembro" half of a screen header, read from São Paulo instead of the device clock:
 * a tablet set to another zone must not open a seller screen on yesterday's or tomorrow's date.
 */
export function saoPauloTodayLongLabel(now = new Date()): string {
  if (Number.isNaN(now.getTime())) return '';
  return SAO_PAULO_DAY_MONTH_FORMAT.format(now);
}

/**
 * The civil year in São Paulo. At 21:00 on 31 December the business year is still the one that
 * ends that night, whatever the device clock already flipped to.
 */
export function saoPauloYear(now = new Date()): number {
  if (Number.isNaN(now.getTime())) return Number.NaN;
  return Number(SAO_PAULO_YEAR_FORMAT.format(now));
}

export function saoPauloPeriodRange(period: DashboardPeriod, now = new Date()): { startDateUtc?: string; endDateUtc?: string } {
  if (period === 'all') return {};
  if (Number.isNaN(now.getTime())) return {};

  const daysBack = period === 'week' ? 6 : period === 'month' ? 29 : 0;
  const startDay = shiftSaoPauloDay(saoPauloDateParts(now), -daysBack);

  return {
    startDateUtc: saoPauloDayStartUtc(startDay.year, startDay.month, startDay.day).toISOString(),
    endDateUtc: now.toISOString(),
  };
}

function saoPauloDateParts(value: Date): { year: number; month: number; day: number } {
  const parts = SAO_PAULO_DAY_FORMAT.formatToParts(value);
  const read = (type: string): number => Number(parts.find((part) => part.type === type)?.value);

  return { year: read('year'), month: read('month'), day: read('day') };
}

/** Local civil date (yyyy-MM-dd) in America/Sao_Paulo, without recalculating per request. */
export function saoPauloTodayIso(now = new Date()): string {
  if (Number.isNaN(now.getTime())) return '';
  const parts = saoPauloDateParts(now);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/**
 * The São Paulo civil date of any instant, as yyyy-MM-dd. Used to count whole days between a
 * business deadline and today: comparing instants a few hours apart would flip the count near
 * local midnight, and comparing UTC days would flip it for anyone west of Greenwich.
 */
export function saoPauloDayIso(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return SAO_PAULO_DAY_FORMAT.format(date);
}

/**
 * Exclusive end of the current São Paulo civil day (next local midnight, expressed in UTC).
 *
 * The operational day board uses this as its upper bound instead of the browser's current
 * instant: a brand-new order must not be filtered out because the device clock is a few seconds
 * behind the server that stamped `CreatedAtUtc`.
 */
export function saoPauloTodayEndExclusive(now = new Date()): string {
  if (Number.isNaN(now.getTime())) return '';
  const nextDay = shiftSaoPauloDay(saoPauloDateParts(now), 1);
  return saoPauloDayStartUtc(nextDay.year, nextDay.month, nextDay.day).toISOString();
}

/** Shifts a civil date by whole days without going through an instant, so DST never moves it. */
function shiftSaoPauloDay(parts: { year: number; month: number; day: number }, days: number): { year: number; month: number; day: number } {
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/**
 * First instant of a São Paulo civil day, in UTC.
 *
 * The offset is read from America/Sao_Paulo instead of assumed: a fixed -3h shifts every range
 * before 2019, when the zone still had DST. Mirrors `SaoPauloCalendar.StartOfDayUtc` on the
 * backend, whose rules fall out of "first instant whose local date is that day": a skipped
 * midnight lands on the day's first existing instant, an ambiguous one on its earliest.
 */
function saoPauloDayStartUtc(year: number, month: number, day: number): Date {
  const target = Date.UTC(year, month - 1, day);
  let low = target - 36 * 60 * 60 * 1000;
  let high = target + 36 * 60 * 60 * 1000;

  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (saoPauloDayKey(new Date(mid)) >= target) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }

  return new Date(low);
}

/** Civil date of an instant as a UTC-encoded day number, comparable across a zone transition. */
function saoPauloDayKey(value: Date): number {
  const parts = saoPauloDateParts(value);
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

/** Formats a civil yyyy-MM-dd date as dd/MM/yyyy without timezone conversion. */
export function formatSaoPauloIsoDate(isoDate: string): string {
  const parts = parseIsoDate(isoDate);
  if (!parts) return '';
  return `${pad2(parts.day)}/${pad2(parts.month)}/${parts.year}`;
}

export function analyticsDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function analyticsMaxWeekBlock(year: number, month: number): number {
  return Math.ceil(analyticsDaysInMonth(year, month) / 7);
}

export function analyticsWeekBlockForDay(year: number, month: number, day: number): number {
  const block = Math.floor((day - 1) / 7) + 1;
  return Math.min(Math.max(block, 1), analyticsMaxWeekBlock(year, month));
}

export function analyticsWeekBlockStartIso(anchorIso: string, block: number): string {
  const parts = parseIsoDate(anchorIso);
  if (!parts) return '';
  const startDay = (Math.min(Math.max(block, 1), analyticsMaxWeekBlock(parts.year, parts.month)) - 1) * 7 + 1;
  return `${parts.year}-${pad2(parts.month)}-${pad2(startDay)}`;
}

export function analyticsWeekBlockEndIso(anchorIso: string, block: number): string {
  const parts = parseIsoDate(anchorIso);
  if (!parts) return '';
  const maxBlock = analyticsMaxWeekBlock(parts.year, parts.month);
  const safeBlock = Math.min(Math.max(block, 1), maxBlock);
  const startDay = (safeBlock - 1) * 7 + 1;
  const endDay = Math.min(startDay + 6, analyticsDaysInMonth(parts.year, parts.month));
  return `${parts.year}-${pad2(parts.month)}-${pad2(endDay)}`;
}

export function analyticsWeekBlockLabel(block: number, year: number, month: number): string {
  const maxBlock = analyticsMaxWeekBlock(year, month);
  const safeBlock = Math.min(Math.max(block, 1), maxBlock);
  const startDay = (safeBlock - 1) * 7 + 1;
  const endDay = Math.min(startDay + 6, analyticsDaysInMonth(year, month));
  const monthName = MONTH_NAMES_PT_BR[month - 1] ?? '';
  return `Dias ${startDay} a ${endDay} de ${monthName} de ${year}`;
}

const MONTH_NAMES_PT_BR = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

function parseIsoDate(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > analyticsDaysInMonth(year, month)) {
    return null;
  }

  return { year, month, day };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}
