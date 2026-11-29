import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

vi.mock('@hotmeshio/hotmesh', async () => {
  const h = await import('../../helpers/retention-harness');
  return { DBA: h.dba, Virtual: h.virtual };
});
vi.mock('../../../lib/db', async () => (await import('../../helpers/retention-harness')).db);

import { eventRegistry } from '../../../lib/events';
import { InMemoryEventAdapter } from '../../../lib/events/memory';
import { RetentionRunner, localRunner } from '../../../services/retention/runner';
import { commandSession } from '../../../services/retention/sessions';
import { DEFAULT_PACING } from '../../../services/retention/policy';
import { daysAgo, planPayload, pressure } from '../../helpers/retention-fixtures';
import { advanceClock, db, dba, installTables, resetHarness, settle, tables } from '../../helpers/retention-harness';
import { settleInterrupted } from '../../../services/retention/sessions';

const actor = { userId: '00000000-0000-4000-8000-0000000000e1' };
const events = new InMemoryEventAdapter();
eventRegistry.register(events);

const verbs = () => events.events.map((e) => e.type.split('.').pop());
const finished = () => events.events.some((e) => /\.(completed|cancelled|failed|interrupted)$/.test(e.type));
const row = (id: string) => tables.sessions.get(id);
const twoTargets = planPayload({
  targets: [
    { target: 'worker_streams', before: daysAgo(40), includeDeadLettered: false, eligible: 10_000 },
    { target: 'jobs', before: daysAgo(90), includeDeadLettered: false, eligible: 100 },
  ],
  totalEligible: 10_100,
});
const start = (pacing = DEFAULT_PACING, plan = twoTargets) =>
  RetentionRunner.start({ plan, pacing, kind: 'manual', scheduleId: null, startedBy: actor.userId });

beforeEach(() => {
  resetHarness();
  events.clear();
});
afterAll(() => eventRegistry.clear());

describe('RetentionRunner control', () => {
  it('pauses on a pressure guardrail and resumes once it stays clear for 30s', async () => {
    installTables({ worker_streams: 10_000, jobs: 100 });
    dba.readRetentionPressure
      .mockResolvedValueOnce(pressure())
      .mockResolvedValueOnce(pressure({ blockedSessions: 2 }))
      .mockResolvedValue(pressure());
    const session = await start();
    await settle(finished);
    const paused = events.events.find((e) => e.type.endsWith('.paused'))!.data as any;
    expect(paused.pauseReason).toBe('blocking');
    expect(paused.guardrails.find((g: any) => g.key === 'blocking')).toMatchObject({ tripped: true, value: 2 });
    expect(verbs()).toContain('resumed');
    expect(row(session.id).status).toBe('completed');
  });

  it('applies an operator pause from the session row and keeps it until resumed', async () => {
    installTables({ worker_streams: 10_000, jobs: 100 }, { msFor: () => 300 });
    const session = await start();
    const requested = await commandSession(session.id, 'pause', actor);
    expect(requested.requestedCommand).toBe('pause');
    await settle(() => row(session.id).status === 'paused');
    expect(row(session.id)).toMatchObject({ pause_reason: 'operator', requested_command: null });
    const batches = row(session.id).batches;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(row(session.id).batches).toBe(batches);
    await commandSession(session.id, 'resume', actor);
    await settle(finished);
    expect(row(session.id).status).toBe('completed');
  });

  it('cancels after the current batch and stops later targets', async () => {
    installTables({ worker_streams: 10_000, jobs: 100 }, { msFor: () => 300 });
    const session = await start();
    await settle(() => row(session.id).batches >= 2);
    await commandSession(session.id, 'cancel', actor);
    await settle(finished);
    const final = row(session.id);
    expect(final.status).toBe('cancelled');
    expect(final.progress.targets.map((t: any) => t.status)).toEqual(['stopped', 'stopped']);
    expect(Number(final.deleted)).toBeLessThan(10_100);
  });

  it('refuses commands a finished session cannot take', async () => {
    installTables({ worker_streams: 10, jobs: 1 });
    const session = await start();
    await settle(finished);
    await expect(commandSession(session.id, 'pause', actor)).rejects.toMatchObject({ status: 409 });
    await expect(commandSession('00000000-0000-4000-8000-000000000999', 'pause', actor)).rejects.toMatchObject({ status: 404 });
  });

  it('halves on lock timeouts, pauses after three in a row, and resumes on command', async () => {
    const { calls } = installTables({ worker_streams: 10_000, jobs: 100 });
    const timeout = () => Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' });
    const real = dba.deleteRetentionBatch.getMockImplementation()!;
    dba.deleteRetentionBatch.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockImplementation(real);
    const session = await start();
    await settle(() => row(session.id).status === 'paused');
    expect(row(session.id).pause_reason).toBe('errors');
    await commandSession(session.id, 'resume', actor);
    await settle(finished);
    expect(row(session.id).status).toBe('completed');
    expect(calls[0].limit).toBe(125);
  });

  it('stops cleanly at maxMinutes with remaining targets stopped', async () => {
    installTables({ worker_streams: 10_000, jobs: 100 }, { msFor: () => 20_000 });
    const session = await start({ ...DEFAULT_PACING, maxMinutes: 1 });
    await settle(finished);
    expect(row(session.id).status).toBe('completed');
    expect(row(session.id).progress.targets.map((t: any) => t.status)).toEqual(['stopped', 'stopped']);
  });

  it('leaves the session interrupted on shutdown, then resumes from the watermark within its caps', async () => {
    const { calls, remaining } = installTables({ worker_streams: 10_000, jobs: 100 }, { msFor: () => 300 });
    const session = await start();
    await settle(() => row(session.id).batches >= 2);
    await localRunner()!.interrupt();
    expect(row(session.id)).toMatchObject({ status: 'interrupted' });
    const deletedBefore = Number(row(session.id).deleted);
    const watermark = row(session.id).progress.targets[0].watermark;

    events.clear();
    const firstAfter = calls.length;
    const resumed = await commandSession(session.id, 'resume', actor);
    expect(resumed.status).toBe('running');
    await settle(finished);
    expect(calls[firstAfter].after).toEqual(watermark);
    expect(row(session.id)).toMatchObject({ status: 'completed', deleted: 10_100 });
    expect(Number(row(session.id).deleted)).toBeGreaterThan(deletedBefore);
    expect(remaining).toEqual({ worker_streams: 0, jobs: 0 });
  });

  it('stops without touching the row when its backend goes away, leaving it to be marked interrupted', async () => {
    installTables({ worker_streams: 10_000, jobs: 100 }, { msFor: () => 300 });
    const session = await start();
    await settle(() => row(session.id).batches >= 2);
    db.clients[0].emit('end');
    await settle(() => db.clients[0].ended);
    expect(localRunner()).toBeNull();
    expect(row(session.id).status).toBe('running');
    expect(finished()).toBe(false);
    advanceClock(120_000);
    await settleInterrupted();
    expect(row(session.id).status).toBe('interrupted');
  });
});
