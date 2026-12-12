import { saoPauloDayIso, saoPauloTodayIso } from '../../core/utils/sao-paulo-date.helper';
import { AdminStoreSubscriptionStatus } from '../../shared/models/admin-store.model';

export type StoreBillingBadgeKind = 'on-time' | 'due-soon' | 'grace' | 'blocked' | 'none';

export interface StoreBillingBadge {
  kind: StoreBillingBadgeKind;
  label: string;
  className: string;
}

export interface StoreBillingFacts {
  status: AdminStoreSubscriptionStatus;
  nextDueDateUtc: string | null;
}

export interface StoreBillingRules {
  /** Dias de aviso configurados globalmente, em qualquer ordem. */
  warningDays: readonly number[];
  /** Dias de carência após o vencimento antes de bloquear. */
  graceDays: number;
}

const LABELS: Record<StoreBillingBadgeKind, string> = {
  'on-time': 'Em Dia',
  'due-soon': 'Próximo ao Vencimento',
  grace: 'Em Tolerância',
  blocked: 'Bloqueado',
  none: 'Sem assinatura',
};

const CLASSES: Record<StoreBillingBadgeKind, string> = {
  'on-time': 'badge is-success',
  'due-soon': 'badge is-warning',
  grace: 'badge is-warning',
  blocked: 'badge is-danger',
  none: 'badge is-neutral',
};

/**
 * O backend devolve apenas `Active`/`Overdue`/`Blocked`/`None`; os quatro estados pedidos pela
 * operação (Em Dia, Próximo ao Vencimento, Em Tolerância, Bloqueado) saem do vencimento somado à
 * régua global (`warningDays` + `graceDays`). O selo persistido continua mandando: um `Blocked`
 * gravado pela régua diária nunca é rebaixado por uma data que pareça no prazo.
 */
export function deriveStoreBillingBadge(
  facts: StoreBillingFacts,
  rules: StoreBillingRules,
  now = new Date(),
): StoreBillingBadge {
  const kind = deriveKind(facts, rules, now);
  return { kind, label: LABELS[kind], className: CLASSES[kind] };
}

function deriveKind(
  facts: StoreBillingFacts,
  rules: StoreBillingRules,
  now: Date,
): StoreBillingBadgeKind {
  if (facts.status === 'None') return 'none';
  if (facts.status === 'Blocked') return 'blocked';

  const dueDay = facts.nextDueDateUtc ? saoPauloDayIso(facts.nextDueDateUtc) : '';
  const today = saoPauloTodayIso(now);

  if (!dueDay || !today) {
    return facts.status === 'Overdue' ? 'grace' : 'on-time';
  }

  const daysUntilDue = wholeDaysBetween(today, dueDay);

  if (daysUntilDue < 0) {
    return -daysUntilDue > Math.max(rules.graceDays, 0) ? 'blocked' : 'grace';
  }

  const warningWindow = Math.max(0, ...rules.warningDays);
  return daysUntilDue <= warningWindow ? 'due-soon' : 'on-time';
}

function wholeDaysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}
