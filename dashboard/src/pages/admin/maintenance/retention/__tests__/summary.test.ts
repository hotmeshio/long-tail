import { describe, it, expect } from 'vitest';
import { describePlan, keptTotal, sessionDurationMs, summarizeScope } from '../summary';
import { rulerModel } from '../cleanup/CutoffRuler';
import { deleteBlocker } from '../cleanup/ReviewStep';
import { DAY_MS } from '../helpers';
import { PLAN_RESPONSE } from './fixtures';

describe('summarizeScope', () => {
  it('orders tables and abbreviates ages', () => {
    expect(summarizeScope([
      { target: 'engine_streams', olderThan: { amount: 2, unit: 'weeks' } },
      { target: 'jobs', olderThan: { amount: 90, unit: 'days' } },
      { target: 'worker_streams', olderThan: { amount: 4, unit: 'months' } },
    ])).toBe('Jobs > 90d · Worker > 4mo · Engine > 2w');
  });

  it('includes escalations after the other tables', () => {
    expect(summarizeScope([
      { target: 'escalations', olderThan: { amount: 180, unit: 'days' } },
      { target: 'jobs', olderThan: { amount: 90, unit: 'days' } },
    ])).toBe('Jobs > 90d · Escalations > 180d');
  });

  it('names an empty scope', () => {
    expect(summarizeScope([])).toBe('No tables');
  });
});

describe('describePlan', () => {
  it('leads with what goes, what stays, and the newest instant touched', () => {
    const lead = describePlan(PLAN_RESPONSE.survey);
    expect(lead.removes).toMatch(/^Removes 1,200 jobs from .+ to .+\.$/);
    expect(lead.keeps).toBe('Keeps 255 rows in place.');
    expect(lead.newest).toBe('2026-08-29T23:00:00Z');
  });

  it('says every row stays when nothing is eligible', () => {
    const survey = { ...PLAN_RESPONSE.survey, targets: [{ ...PLAN_RESPONSE.survey.targets[0], eligible: 0, oldest: null, newest: null }] };
    const lead = describePlan(survey);
    expect(lead.removes).toBe('Every row in scope stays.');
    expect(lead.newest).toBeNull();
  });
});

describe('keptTotal and sessionDurationMs', () => {
  it('sums kept reasons', () => {
    expect(keptTotal({ open: 2, inRetention: 3, deadLettered: undefined })).toBe(5);
  });

  it('measures finished sessions only', () => {
    expect(sessionDurationMs({ startedAt: '2026-01-01T00:00:00Z', finishedAt: '2026-01-01T00:01:30Z' })).toBe(90_000);
    expect(sessionDurationMs({ startedAt: '2026-01-01T00:00:00Z', finishedAt: null })).toBeNull();
  });
});

describe('rulerModel', () => {
  it('places the floor between the cutoff and now', () => {
    const m = rulerModel('2026-06-01T00:00:00Z', '2026-08-30T00:00:00Z', '2026-11-28T00:00:00Z', 30);
    expect(m.start).toBe(new Date('2026-06-01T00:00:00Z').getTime());
    expect(m.floor).toBe(m.end - 30 * DAY_MS);
    expect(m.cutoff).toBeLessThan(m.floor);
  });

  it('shows some deleted window when nothing is in scope', () => {
    const m = rulerModel(null, '2026-08-30T00:00:00Z', '2026-11-28T00:00:00Z', 30);
    expect(m.start).toBeLessThan(m.cutoff);
  });
});

describe('deleteBlocker', () => {
  const base = { expired: false, sessionActive: false, stale: false, total: 10 };

  it('allows delete on a fresh plan with rows', () => {
    expect(deleteBlocker(base)).toBeNull();
  });

  it('names the first thing to fix', () => {
    expect(deleteBlocker({ ...base, sessionActive: true, stale: true })).toMatch(/session is running/);
    expect(deleteBlocker({ ...base, stale: true, expired: true })).toMatch(/scope changed/);
    expect(deleteBlocker({ ...base, expired: true })).toMatch(/expired/);
    expect(deleteBlocker({ ...base, total: 0 })).toMatch(/Every row in scope stays/);
  });
});
