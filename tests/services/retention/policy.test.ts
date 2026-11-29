import { describe, it, expect, afterEach } from 'vitest';

import {
  assertFloor, buildPolicy, carriesAttributes, criteriaFor, floorDays, resolveBefore, resolvePacing, resolvePlanTargets,
} from '../../../services/retention/policy';
import { configureRetentionMinimums, resetRetentionMinimums } from '../../../services/retention/minimums';
import { RetentionError, RetentionMinimumError } from '../../../services/retention/errors';
import { NOW, daysAgo } from '../../helpers/retention-fixtures';

afterEach(() => resetRetentionMinimums());

function statusOf(fn: () => unknown): number | undefined {
  try { fn(); } catch (err) { return err instanceof RetentionError ? err.status : -1; }
  return undefined;
}

describe('retention minimums', () => {
  it('defaults jobs and messages to 30 days and escalations to 90', () => {
    expect(['jobs', 'worker_streams', 'engine_streams', 'escalations'].map((t) => floorDays(t as any))).toEqual([30, 30, 30, 90]);
  });

  it('follows the start config, per target', () => {
    configureRetentionMinimums({ jobs: 90, engine_streams: 0 });
    expect(floorDays('jobs')).toBe(90);
    expect(floorDays('worker_streams')).toBe(30);
    expect(floorDays('engine_streams')).toBe(0);
    expect(statusOf(() => assertFloor('jobs', daysAgo(89), NOW))).toBe(422);
    expect(statusOf(() => assertFloor('engine_streams', NOW.toISOString(), NOW))).toBeUndefined();
  });

  it('refuses with a minimum error the scheduler can tell apart', () => {
    expect(() => assertFloor('jobs', daysAgo(1), NOW)).toThrow(RetentionMinimumError);
    expect(() => assertFloor('jobs', daysAgo(1), NOW)).toThrow(/30-day minimum retention/);
  });

  it('accepts a scope at the floor and refuses one inside it with 422', () => {
    expect(statusOf(() => assertFloor('jobs', daysAgo(30), NOW))).toBeUndefined();
    expect(statusOf(() => assertFloor('jobs', daysAgo(29), NOW))).toBe(422);
  });

  it('names the earliest allowed instant in the refusal', () => {
    expect(() => assertFloor('jobs', daysAgo(1), NOW)).toThrow(/choose 2026-10-29T12:00:00.000Z or earlier/);
  });
});

describe('resolveBefore', () => {
  it('turns ages into absolute instants, months by the calendar', () => {
    expect(resolveBefore({ target: 'jobs', olderThan: { amount: 36, unit: 'hours' } }, NOW)).toBe('2026-11-27T00:00:00.000Z');
    expect(resolveBefore({ target: 'jobs', olderThan: { amount: 2, unit: 'weeks' } }, NOW)).toBe('2026-11-14T12:00:00.000Z');
    expect(resolveBefore({ target: 'jobs', olderThan: { amount: 3, unit: 'months' } }, NOW)).toBe('2026-08-28T12:00:00.000Z');
  });

  it('accepts an exact instant', () => {
    expect(resolveBefore({ target: 'jobs', before: '2026-09-01T00:00:00Z' }, NOW)).toBe('2026-09-01T00:00:00.000Z');
  });

  it('requires exactly one of olderThan or before, and sane values', () => {
    expect(statusOf(() => resolveBefore({ target: 'jobs' }, NOW))).toBe(400);
    expect(statusOf(() => resolveBefore({ target: 'jobs', before: '2026-01-01', olderThan: { amount: 1, unit: 'days' } }, NOW))).toBe(400);
    expect(statusOf(() => resolveBefore({ target: 'jobs', olderThan: { amount: 0, unit: 'days' } }, NOW))).toBe(400);
    expect(statusOf(() => resolveBefore({ target: 'jobs', olderThan: { amount: 1.5, unit: 'months' } }, NOW))).toBe(400);
    expect(statusOf(() => resolveBefore({ target: 'jobs', olderThan: { amount: 1, unit: 'years' as any } }, NOW))).toBe(400);
    expect(statusOf(() => resolveBefore({ target: 'jobs', before: 'yesterday' }, NOW))).toBe(400);
  });
});

describe('criteriaFor', () => {
  it('guards escalations with the relay reference and leaves other targets as they are', () => {
    const asOf = NOW.toISOString();
    expect(criteriaFor({ target: 'escalations', before: daysAgo(120), includeDeadLettered: false }, asOf)).toEqual({
      target: 'escalations', before: daysAgo(120), includeDeadLettered: false, asOf,
      references: [{ table: 'public.lt_durable_waits', column: 'escalation_id', openColumn: 'delivered_at' }],
    });
    expect(criteriaFor({ target: 'jobs', before: daysAgo(120), includeDeadLettered: false }, asOf)).not.toHaveProperty('references');
  });

  it('treats only jobs as carrying attribute rows', () => {
    expect(['jobs', 'worker_streams', 'engine_streams', 'escalations'].map((t) => carriesAttributes(t as any))).toEqual([true, false, false, false]);
  });

  it('refuses escalations inside their 90-day default minimum', () => {
    expect(statusOf(() => resolvePlanTargets({ appId: 'durable', targets: [{ target: 'escalations', olderThan: { amount: 60, unit: 'days' } }] }, NOW))).toBe(422);
    expect(statusOf(() => resolvePlanTargets({ appId: 'durable', targets: [{ target: 'escalations', olderThan: { amount: 90, unit: 'days' } }] }, NOW))).toBeUndefined();
  });

  it('keeps escalations free of dead-letter settings', () => {
    const [resolved] = resolvePlanTargets({ appId: 'durable', targets: [{ target: 'escalations', olderThan: { amount: 120, unit: 'days' }, includeDeadLettered: true }] }, NOW);
    expect(resolved.includeDeadLettered).toBe(false);
  });
});

describe('resolvePlanTargets', () => {
  it('returns targets in run order with dead letters only for streams', () => {
    const resolved = resolvePlanTargets({
      appId: 'durable',
      targets: [
        { target: 'jobs', olderThan: { amount: 90, unit: 'days' }, includeDeadLettered: true },
        { target: 'engine_streams', olderThan: { amount: 40, unit: 'days' }, includeDeadLettered: true },
      ],
    }, NOW);
    expect(resolved.map((t) => [t.target, t.includeDeadLettered])).toEqual([['engine_streams', true], ['jobs', false]]);
  });

  it('refuses duplicates, unknown targets, empty lists and floor violations', () => {
    expect(statusOf(() => resolvePlanTargets({ appId: 'durable', targets: [] }, NOW))).toBe(400);
    expect(statusOf(() => resolvePlanTargets({ appId: '', targets: [{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }] }, NOW))).toBe(400);
    expect(statusOf(() => resolvePlanTargets({ appId: 'durable', targets: [{ target: 'tasks' as any, olderThan: { amount: 90, unit: 'days' } }] }, NOW))).toBe(400);
    expect(statusOf(() => resolvePlanTargets({
      appId: 'durable',
      targets: [{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }, { target: 'jobs', olderThan: { amount: 91, unit: 'days' } }],
    }, NOW))).toBe(400);
    expect(statusOf(() => resolvePlanTargets({ appId: 'durable', targets: [{ target: 'jobs', olderThan: { amount: 9, unit: 'days' } }] }, NOW))).toBe(422);
  });
});

describe('resolvePacing', () => {
  it('fills defaults and keeps values inside bounds', () => {
    expect(resolvePacing(undefined)).toEqual({ targetBatchMs: 300, maxRowsPerBatch: 25_000, restRatio: 1, maxMinutes: null });
    expect(resolvePacing({ restRatio: 0, maxMinutes: 60 })).toMatchObject({ restRatio: 0, maxMinutes: 60 });
  });

  it('refuses values outside bounds with 400', () => {
    expect(statusOf(() => resolvePacing({ targetBatchMs: 10 }))).toBe(400);
    expect(statusOf(() => resolvePacing({ maxRowsPerBatch: 1_000_000 }))).toBe(400);
    expect(statusOf(() => resolvePacing({ restRatio: -1 }))).toBe(400);
    expect(statusOf(() => resolvePacing({ maxMinutes: 0 }))).toBe(400);
  });
});

describe('buildPolicy', () => {
  it('prefers the durable app and reports signing readiness', () => {
    const policy = buildPolicy([{ schema: 'graph', tables: ['jobs'] }, { schema: 'durable', tables: ['jobs'] }], false);
    expect(policy.defaultAppId).toBe('durable');
    expect(policy.signingReady).toBe(false);
    expect(policy.targets.map((t) => t.target)).toEqual(['engine_streams', 'worker_streams', 'jobs', 'escalations']);
    expect(policy.targets.find((t) => t.target === 'escalations')).toMatchObject({ label: 'Ended escalations', floorDays: 90, suggestedDays: 180 });
    expect(policy.targets.every((t) => t.suggestedDays >= t.floorDays)).toBe(true);
    expect(policy.schedules).toEqual({ maxRowsPerRun: { min: 1_000, max: 5_000_000, default: 250_000 }, failureLimit: 3 });
  });
});
