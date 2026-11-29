import { describe, it, expect } from 'vitest';
import { draftFromSchedule, draftFromSession, draftToBody, scopeFloorProblem } from '../schedules/schedule-draft';
import { COMPLETED_SESSION, POLICY, SCHEDULE } from './fixtures';

const CHICAGO = -360;

describe('draftFromSession', () => {
  it('prefills the session scope, a name, and policy defaults', () => {
    const draft = draftFromSession(COMPLETED_SESSION, POLICY);
    expect(draft.name).toBe('Jobs > 90d · Worker > 90d cleanup');
    expect(draft.scope).toEqual(COMPLETED_SESSION.scope);
    expect(draft.scope).not.toBe(COMPLETED_SESSION.scope);
    expect(draft.maxRowsPerRun).toBe('250000');
  });
});

describe('draftFromSchedule', () => {
  it('reads the stored UTC cron back into local terms', () => {
    const draft = draftFromSchedule(SCHEDULE, POLICY, CHICAGO);
    expect(draft.cadence).toMatchObject({ kind: 'daily', time: '02:00' });
    expect(draft.pacing.maxMinutes).toBe('');
  });
});

describe('draftToBody', () => {
  it('builds a request with the UTC cron and the session id', () => {
    const draft = { ...draftFromSession(COMPLETED_SESSION, POLICY), cadence: { ...draftFromSession(COMPLETED_SESSION, POLICY).cadence, kind: 'daily' as const, time: '02:00' } };
    const { body, problems } = draftToBody(draft, POLICY, CHICAGO, 'session-0');
    expect(problems).toEqual([]);
    expect(body).toMatchObject({ cron: '0 8 * * *', sessionId: 'session-0', appId: 'durable', maxRowsPerRun: 250_000 });
  });

  it('collects every problem instead of building a request', () => {
    const draft = {
      ...draftFromSession(COMPLETED_SESSION, POLICY),
      maxRowsPerRun: '5',
      scope: [{ target: 'jobs' as const, olderThan: { amount: 5, unit: 'days' as const } }],
    };
    const { body, problems } = draftToBody(draft, POLICY, 0);
    expect(body).toBeNull();
    expect(problems.join(' ')).toMatch(/per-run cap/);
    expect(problems.join(' ')).toMatch(/30-day minimum/);
  });
});

describe('scopeFloorProblem', () => {
  it('measures months and weeks against the floor', () => {
    expect(scopeFloorProblem({ target: 'jobs', olderThan: { amount: 1, unit: 'months' } }, POLICY)).toBeNull();
    expect(scopeFloorProblem({ target: 'jobs', olderThan: { amount: 3, unit: 'weeks' } }, POLICY)).toMatch(/30 days/);
    expect(scopeFloorProblem({ target: 'engine_streams', olderThan: { amount: 1, unit: 'weeks' } }, POLICY)).toBeNull();
    expect(scopeFloorProblem({ target: 'jobs', olderThan: { amount: 0, unit: 'days' } }, POLICY)).toMatch(/above zero/);
  });
});
