import { describe, it, expect } from 'vitest';

import { RetentionError } from '../../../services/retention/errors';
import { DAY_MS, resolveBefore, resolvePlanTargets, subtractMonths } from '../../../services/retention/policy';

const at = (iso: string) => new Date(iso);
const monthsAgo = (now: string, amount: number) =>
  resolveBefore({ target: 'jobs', olderThan: { amount, unit: 'months' } }, at(now));

function statusOf(fn: () => unknown): number | undefined {
  try {
    fn();
    return undefined;
  } catch (err) {
    return err instanceof RetentionError ? err.status : -1;
  }
}

describe('calendar months', () => {
  it('clamps to the last day of a shorter month instead of rolling forward', () => {
    expect(monthsAgo('2026-05-31T12:00:00Z', 3)).toBe('2026-02-28T12:00:00.000Z');
    expect(monthsAgo('2026-03-31T08:30:00Z', 1)).toBe('2026-02-28T08:30:00.000Z');
    expect(monthsAgo('2026-07-31T00:00:00Z', 1)).toBe('2026-06-30T00:00:00.000Z');
  });

  it('handles leap years both ways', () => {
    expect(monthsAgo('2028-03-31T12:00:00Z', 1)).toBe('2028-02-29T12:00:00.000Z');
    expect(monthsAgo('2028-02-29T12:00:00Z', 12)).toBe('2027-02-28T12:00:00.000Z');
    expect(monthsAgo('2029-02-28T12:00:00Z', 12)).toBe('2028-02-28T12:00:00.000Z');
  });

  it('crosses year boundaries', () => {
    expect(monthsAgo('2027-01-15T12:00:00Z', 2)).toBe('2026-11-15T12:00:00.000Z');
    expect(monthsAgo('2027-01-31T12:00:00Z', 2)).toBe('2026-11-30T12:00:00.000Z');
    expect(monthsAgo('2027-03-01T00:00:00Z', 24)).toBe('2025-03-01T00:00:00.000Z');
  });

  it('never lands later than the calendar age, for every day across three years', () => {
    for (let t = Date.UTC(2026, 0, 1, 12); t < Date.UTC(2029, 0, 1); t += DAY_MS) {
      const now = new Date(t);
      for (let months = 1; months <= 24; months++) {
        const cutoff = subtractMonths(now, months);
        // Same day of month, or the target month's last day when it is shorter.
        expect(cutoff.getUTCDate()).toBeLessThanOrEqual(now.getUTCDate());
        const monthsBack = (now.getUTCFullYear() - cutoff.getUTCFullYear()) * 12 + now.getUTCMonth() - cutoff.getUTCMonth();
        expect(monthsBack).toBe(months);
        expect(cutoff.getUTCHours()).toBe(now.getUTCHours());
        expect(now.getTime() - cutoff.getTime()).toBeGreaterThanOrEqual(months * 28 * DAY_MS);
      }
    }
  });
});

describe('fixed-length units', () => {
  const NOW = at('2026-11-28T12:00:00Z');

  it('treats days and weeks as exact 24-hour multiples in UTC', () => {
    expect(resolveBefore({ target: 'jobs', olderThan: { amount: 365, unit: 'days' } }, NOW)).toBe('2025-11-28T12:00:00.000Z');
    expect(resolveBefore({ target: 'jobs', olderThan: { amount: 52, unit: 'weeks' } }, NOW)).toBe('2025-11-29T12:00:00.000Z');
    expect(resolveBefore({ target: 'jobs', olderThan: { amount: 720, unit: 'hours' } }, NOW)).toBe('2026-10-29T12:00:00.000Z');
  });
});

describe('a mistaken unit cannot reach inside the floor', () => {
  const NOW = at('2026-11-28T12:00:00Z');
  const plan = (amount: number, unit: 'hours' | 'days' | 'weeks' | 'months') =>
    () => resolvePlanTargets({ appId: 'durable', targets: [{ target: 'jobs', olderThan: { amount, unit } }] }, NOW);

  it('refuses 90 hours or 3 weeks where 90 days or 3 months was meant', () => {
    expect(statusOf(plan(90, 'hours'))).toBe(422);
    expect(statusOf(plan(3, 'weeks'))).toBe(422);
    expect(statusOf(plan(90, 'days'))).toBeUndefined();
    expect(statusOf(plan(3, 'months'))).toBeUndefined();
  });

  it('refuses a calendar month that is shorter than a 30-day floor rather than stretching it', () => {
    const marchEnd = at('2027-03-29T12:00:00Z');
    const oneMonth = () => resolvePlanTargets(
      { appId: 'durable', targets: [{ target: 'jobs', olderThan: { amount: 1, unit: 'months' } }] },
      marchEnd,
    );
    expect(statusOf(oneMonth)).toBe(422);
  });
});
