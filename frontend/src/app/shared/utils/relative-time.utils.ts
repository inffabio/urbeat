import { formatSaoPauloDate } from '../../core/utils/sao-paulo-date.helper';

const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo';
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

// Day keys in the business zone: "ontem" is a calendar fact in São Paulo, not a 24h window,
// so a device set to another zone cannot shift the label by one day.
const DAY_KEY_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: SAO_PAULO_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function dayKey(value: Date): string {
  return DAY_KEY_FORMAT.format(value);
}

function calendarDayDiff(from: Date, to: Date): number {
  const parse = (key: string): number => {
    const [year, month, day] = key.split('-').map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((parse(dayKey(to)) - parse(dayKey(from))) / DAY_MS);
}

/**
 * Short relative label for notification feeds ("há 2 horas", "ontem"). Same-day events count
 * minutes and hours; the previous São Paulo calendar day reads "ontem"; up to six days back count
 * days; older entries fall back to the absolute date. A future timestamp (clock skew) reads "agora".
 */
export function formatRelativeTime(
  value: string | Date | null | undefined,
  now: Date = new Date(),
): string {
  if (value === null || value === undefined || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime()) || Number.isNaN(now.getTime())) return '';

  const diffMs = now.getTime() - date.getTime();
  if (diffMs < MINUTE_MS) return 'agora';

  const dayDiff = calendarDayDiff(date, now);
  if (dayDiff === 0) {
    const minutes = Math.floor(diffMs / MINUTE_MS);
    if (minutes < 60) return `há ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;
    const hours = Math.floor(diffMs / HOUR_MS);
    return `há ${hours} ${hours === 1 ? 'hora' : 'horas'}`;
  }
  if (dayDiff === 1) return 'ontem';
  if (dayDiff >= 2 && dayDiff <= 6) return `há ${dayDiff} dias`;
  return formatSaoPauloDate(date);
}
