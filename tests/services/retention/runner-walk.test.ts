import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

vi.mock('@hotmeshio/hotmesh', async () => ({ DBA: (await import('../../helpers/retention-harness')).dba }));
vi.mock('../../../lib/db', async () => (await import('../../helpers/retention-harness')).db);

import { eventRegistry } from '../../../lib/events';
import { InMemoryEventAdapter } from '../../../lib/events/memory';
import { RetentionRunner } from '../../../services/retention/runner';
import { DEFAULT_PACING } from '../../../services/retention/policy';
import { configureRetentionMinimums, resetRetentionMinimums } from '../../../services/retention/minimums';
import { RetentionError } from '../../../services/retention/errors';
import { daysAgo, planPayload } from '../../helpers/retention-fixtures';
import { db, installTables, resetHarness, settle, tables } from '../../helpers/retention-harness';

const USER = '00000000-0000-4000-8000-0000000000e1';
const events = new InMemoryEventAdapter();
eventRegistry.register(events);

const finished = () => events.events.find((e) => /\.(completed|cancelled|failed|interrupted)$/.test(e.type));
const row = (id: string) => tables.sessions.get(id);
const start = (plan = planPayload(), pacing = DEFAULT_PACING) =>
  RetentionRunner.start({ plan, pacing, kind: 'manual', scheduleId: null, startedBy: USER });

beforeEach(() => {
  resetHarness();
  events.clear();
});
afterAll(() => eventRegistry.clear());

const threeTargets = planPayload({
  targets: [
    { target: 'engine_streams', before: daysAgo(10), includeDeadLettered: false, eligible: 3_000 },
    { target: 'worker_streams', before: daysAgo(40), includeDeadLettered: false, eligible: 1_500 },
    { target: 'jobs', before: daysAgo(90), includeDeadLettered: false, eligible: 60 },
  ],
  totalEligible: 4_560,
});

describe('RetentionRunner walk', () => {
  it('walks targets in order, persists the finished session, and releases its backend', async () => {
    const { calls } = installTables({ engine_streams: 3_000, worker_streams: 1_500, jobs: 60 }, { attributesPerJob: 10 });
    const started = await start(threeTargets);
    expect(started).toMatchObject({ status: 'running', kind: 'manual', startedBy: USER });
    await settle(() => Boolean(finished()) && db.clients[0].ended);

    const saved = row(started.id);
    expect(saved).toMatchObject({ status: 'completed', deleted: 4_560, attributes_deleted: 600 });
    expect(saved.finished_at).toBeInstanceOf(Date);
    expect(saved.progress.targets.map((t: any) => t.status)).toEqual(['capped', 'capped', 'capped']);
    expect([...new Set(calls.map((c) => c.target))]).toEqual(['engine_streams', 'worker_streams', 'jobs']);
    expect(events.events[0].type).toBe(`system.maintenance.retention.session.${started.id}.started`);
    expect(db.clients[0].queries.some((q) => q.includes('pg_advisory_unlock'))).toBe(true);
  });

  it('passes each batch the watermark the last one returned, and saves it', async () => {
    const { calls } = installTables({ jobs: 100 });
    const started = await start(planPayload(), { ...DEFAULT_PACING, maxRowsPerBatch: 1_000 });
    await settle(() => Boolean(finished()));
    expect(calls[0].after).toBeNull();
    expect(calls[1].after).toEqual({ at: expect.any(String), id: '1' });
    expect(row(started.id).progress.targets[0].watermark).toEqual({ at: expect.any(String), id: String(calls.length) });
  });

  it('stops each target at its planned count even when more rows qualify', async () => {
    const { remaining } = installTables({ jobs: 500 });
    const started = await start();
    await settle(() => Boolean(finished()));
    expect(row(started.id).progress.targets[0]).toMatchObject({ planned: 100, deleted: 100, status: 'capped' });
    expect(remaining.jobs).toBe(400);
  });

  it('marks a target done when its walk runs out before the cap', async () => {
    installTables({ jobs: 40 });
    const started = await start();
    await settle(() => Boolean(finished()));
    expect(row(started.id).progress.targets[0]).toMatchObject({ deleted: 40, status: 'done' });
  });

  it('refuses with 409 when another backend holds the lock, and ends its client', async () => {
    tables.lockAvailable = false;
    await expect(start()).rejects.toMatchObject({ status: 409 });
    expect(db.clients[0].ended).toBe(true);
    expect(tables.sessions.size).toBe(0);
  });

  it('refuses a second session through the singleton and releases the lock', async () => {
    installTables({ jobs: 1_000 }, { msFor: () => 100 });
    await start(planPayload({ targets: [{ target: 'jobs', before: daysAgo(90), includeDeadLettered: false, eligible: 1_000 }], totalEligible: 1_000 }));
    const second = start(planPayload({ id: 'second000000' }));
    await expect(second).rejects.toBeInstanceOf(RetentionError);
    await expect(second).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/another retention session/) });
    expect(db.clients[1].ended).toBe(true);
    await settle(() => Boolean(finished()));
  });

  it('refuses a plan that already ran', async () => {
    installTables({ jobs: 10 });
    await start();
    await settle(() => Boolean(finished()));
    await expect(start()).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/already ran/) });
  });

  it('halves slow batches and grows quick ones within the row budget', async () => {
    const { calls } = installTables({ engine_streams: 20_000 }, { msFor: (limit) => (limit > 2_000 ? 900 : 50) });
    await start(planPayload({ targets: [{ target: 'engine_streams', before: daysAgo(10), includeDeadLettered: false, eligible: 20_000 }], totalEligible: 20_000 }));
    await settle(() => Boolean(finished()));
    const sizes = calls.map((c) => c.limit);
    expect(sizes[0]).toBe(1_000);
    expect(sizes[1]).toBe(1_500);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(DEFAULT_PACING.maxRowsPerBatch);
    expect(sizes.some((s, i) => i > 0 && s < sizes[i - 1])).toBe(true);
  });

  it('sizes job batches by measured attribute rows', async () => {
    const { calls } = installTables({ jobs: 2_000 }, { attributesPerJob: 499, msFor: () => 10 });
    await start(planPayload({ targets: [{ target: 'jobs', before: daysAgo(90), includeDeadLettered: false, eligible: 2_000 }], totalEligible: 2_000 }));
    await settle(() => Boolean(finished()));
    expect(Math.max(...calls.slice(2).map((c) => c.limit))).toBeLessThanOrEqual(50);
  });

  it('fails the session on an unexpected error and still releases its backend', async () => {
    installTables({ jobs: 100 });
    const { dba } = await import('../../helpers/retention-harness');
    dba.deleteRetentionBatch.mockRejectedValueOnce(Object.assign(new Error('relation missing'), { code: '42P01' }));
    const started = await start();
    await settle(() => Boolean(finished()) && db.clients[0].ended);
    expect(row(started.id)).toMatchObject({ status: 'failed', error: 'relation missing' });
  });

  it('passes each target its minimum retention as the in-query guard', async () => {
    configureRetentionMinimums({ jobs: 90, worker_streams: 45, engine_streams: 0 });
    try {
      const { calls } = installTables({ engine_streams: 10, worker_streams: 10, jobs: 10 });
      await start(threeTargets);
      await settle(() => Boolean(finished()));
      const guards = Object.fromEntries(calls.map((c) => [c.target, c.minimumAgeDays]));
      expect(guards).toEqual({ engine_streams: 0, worker_streams: 45, jobs: 90 });
    } finally {
      resetRetentionMinimums();
    }
  });

  it('walks escalations last, one row each, with the relay guard and their 90-day minimum', async () => {
    const { calls } = installTables({ jobs: 10, escalations: 30 });
    await start(planPayload({
      targets: [
        { target: 'jobs', before: daysAgo(90), includeDeadLettered: false, eligible: 10 },
        { target: 'escalations', before: daysAgo(120), includeDeadLettered: false, eligible: 30 },
      ],
      totalEligible: 40,
    }));
    await settle(() => Boolean(finished()));
    const escalationCalls = calls.filter((c) => c.target === 'escalations');
    expect(calls[calls.length - 1].target).toBe('escalations');
    expect(escalationCalls[0]).toMatchObject({
      minimumAgeDays: 90,
      references: [{ table: 'public.lt_durable_waits', column: 'escalation_id', openColumn: 'delivered_at' }],
    });
    expect(calls.filter((c) => c.target === 'jobs').every((c) => c.references === undefined)).toBe(true);
  });
});
