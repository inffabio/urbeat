import { deriveStoreBillingBadge } from './billing-badge.utils';

// 2026-12-10 12:00 São Paulo = 15:00 UTC
const NOW = new Date('2026-12-10T15:00:00Z');

const SETTINGS = { warningDays: [10, 5, 2, 1], graceDays: 5 };

describe('deriveStoreBillingBadge', () => {
  it('marks a store without a subscription', () => {
    const badge = deriveStoreBillingBadge(
      { status: 'None', nextDueDateUtc: null },
      SETTINGS,
      NOW,
    );
    expect(badge.kind).toBe('none');
  });

  it('keeps a store on time when the due date is farther than the largest warning window', () => {
    const badge = deriveStoreBillingBadge(
      { status: 'Active', nextDueDateUtc: '2026-12-25T12:00:00Z' },
      SETTINGS,
      NOW,
    );
    expect(badge.kind).toBe('on-time');
  });

  it('warns when the due date falls inside the largest warning window', () => {
    const badge = deriveStoreBillingBadge(
      { status: 'Active', nextDueDateUtc: '2026-12-20T15:00:00Z' },
      SETTINGS,
      NOW,
    );
    expect(badge.kind).toBe('due-soon');
  });

  it('treats the due day itself as still due soon', () => {
    const badge = deriveStoreBillingBadge(
      { status: 'Active', nextDueDateUtc: '2026-12-10T15:00:00Z' },
      SETTINGS,
      NOW,
    );
    expect(badge.kind).toBe('due-soon');
  });

  it('puts a store in grace while it is late but inside the grace window', () => {
    const badge = deriveStoreBillingBadge(
      { status: 'Active', nextDueDateUtc: '2026-12-07T15:00:00Z' },
      SETTINGS,
      NOW,
    );
    expect(badge.kind).toBe('grace');
  });

  it('blocks a store once it is late beyond the grace window', () => {
    const badge = deriveStoreBillingBadge(
      { status: 'Active', nextDueDateUtc: '2026-12-04T15:00:00Z' },
      SETTINGS,
      NOW,
    );
    expect(badge.kind).toBe('blocked');
  });

  it('honours the status already persisted by the daily ruler', () => {
    const badge = deriveStoreBillingBadge(
      { status: 'Blocked', nextDueDateUtc: '2026-12-30T15:00:00Z' },
      SETTINGS,
      NOW,
    );
    expect(badge.kind).toBe('blocked');
  });

  it('falls back to grace for an overdue store with no due date on record', () => {
    const badge = deriveStoreBillingBadge(
      { status: 'Overdue', nextDueDateUtc: null },
      SETTINGS,
      NOW,
    );
    expect(badge.kind).toBe('grace');
  });

  it('compares civil days in São Paulo, not in the device zone', () => {
    // 2026-12-21T02:00Z is 2026-12-20T23:00 in São Paulo: exactly 10 local days before, so it is
    // due soon — a UTC-day comparison would count 11 days and call it on time.
    const badge = deriveStoreBillingBadge(
      { status: 'Active', nextDueDateUtc: '2026-12-21T02:00:00Z' },
      SETTINGS,
      NOW,
    );
    expect(badge.kind).toBe('due-soon');
  });
});
