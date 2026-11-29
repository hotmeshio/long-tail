import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';

vi.mock('@hotmeshio/hotmesh', async () => {
  const h = await import('../../helpers/retention-harness');
  return { DBA: h.dba, Virtual: h.virtual };
});
vi.mock('../../../lib/db', async () => (await import('../../helpers/retention-harness')).db);

import { config } from '../../../modules/config';
import { eventRegistry } from '../../../lib/events';
import { InMemoryEventAdapter } from '../../../lib/events/memory';
import { signPlan } from '../../../services/retention/plan-token';
import { getSession, listSessions, settleInterrupted, startSession } from '../../../services/retention/sessions';
import { daysAgo, planPayload } from '../../helpers/retention-fixtures';
import { advanceClock, installTables, resetHarness, settle, tables } from '../../helpers/retention-harness';

const actor = { userId: '00000000-0000-4000-8000-0000000000e1' };
const events = new InMemoryEventAdapter();
eventRegistry.register(events);
let saved: string;

beforeEach(() => {
  saved = config.JWT_SECRET;
  (config as any).JWT_SECRET = 'retention-sessions-secret';
  resetHarness();
  events.clear();
});
afterEach(() => { (config as any).JWT_SECRET = saved; });
afterAll(() => eventRegistry.clear());

/** A plan that expires after the real clock, since starting checks expiry against it. */
const plan = (overrides: Parameters<typeof planPayload>[0] = {}) =>
  planPayload({ expiresAt: new Date(Date.now() + 900_000).toISOString(), ...overrides });

const finished = () => events.events.some((e) => /\.(completed|cancelled|failed)$/.test(e.type));

describe('retention sessions', () => {
  it('starts a manual session from a signed plan and the typed phrase', async () => {
    installTables({ jobs: 100 });
    const session = await startSession({ token: signPlan(plan()), confirm: 'delete 100 from durable' }, actor);
    expect(session).toMatchObject({ kind: 'manual', status: 'running', planId: 'abc123def456', startedBy: actor.userId });
    expect(session.scope).toEqual([{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }]);
    await settle(finished);
    expect(tables.sessions.get(session.id).status).toBe('completed');
  });

  it('refuses a wrong phrase with 422 and names the phrase', async () => {
    await expect(startSession({ token: signPlan(plan()), confirm: 'DELETE 99 FROM durable' }, actor))
      .rejects.toMatchObject({ status: 422, message: expect.stringContaining('DELETE 100 FROM durable') });
  });

  it('refuses an empty plan and a cutoff now inside a floor', async () => {
    const empty = plan({ targets: [{ target: 'jobs', before: daysAgo(90), includeDeadLettered: false, eligible: 0 }], totalEligible: 0 });
    await expect(startSession({ token: signPlan(empty), confirm: 'DELETE 0 FROM durable' }, actor)).rejects.toMatchObject({ status: 422 });
    const young = plan({ targets: [{ target: 'jobs', before: new Date().toISOString(), includeDeadLettered: false, eligible: 5 }], totalEligible: 5 });
    await expect(startSession({ token: signPlan(young), confirm: 'DELETE 5 FROM durable' }, actor)).rejects.toMatchObject({ status: 422 });
  });

  it('lists history newest first in pages with the total, and the active session', async () => {
    installTables({ jobs: 100 });
    for (const id of ['plan00000001', 'plan00000002', 'plan00000003']) {
      events.clear();
      await startSession({ token: signPlan(plan({ id })), confirm: 'DELETE 100 FROM durable' }, actor);
      await settle(finished);
      advanceClock(1_000);
      installTables({ jobs: 100 });
    }
    const first = await listSessions({ limit: 2 });
    expect(first.sessions.map((s) => s.planId)).toEqual(['plan00000003', 'plan00000002']);
    expect(first).toMatchObject({ total: 3, active: null });
    const second = await listSessions({ limit: 2, offset: 2 });
    expect(second.sessions.map((s) => s.planId)).toEqual(['plan00000001']);
    expect(second.total).toBe(3);
    expect((await listSessions({ limit: 2, offset: 10 })).sessions).toEqual([]);
    await expect(listSessions({ offset: -1 })).rejects.toMatchObject({ status: 400 });
    await expect(listSessions({ offset: 1.5 })).rejects.toMatchObject({ status: 400 });
  });

  it('marks a session with a stale heartbeat and a free lock interrupted, and says so', async () => {
    installTables({ jobs: 100 });
    const session = await startSession({ token: signPlan(plan()), confirm: 'DELETE 100 FROM durable' }, actor);
    await settle(finished);
    const row = tables.sessions.get(session.id);
    Object.assign(row, { status: 'running', heartbeat_at: new Date(Date.parse('2026-11-28T11:00:00Z')) });
    tables.lockHeld = true;
    await settleInterrupted();
    expect(row.status).toBe('running');
    tables.lockHeld = false;
    await settleInterrupted();
    expect(row.status).toBe('interrupted');
    expect(events.events.some((e) => e.type === `system.maintenance.retention.session.${session.id}.interrupted`)).toBe(true);
    expect((await getSession(session.id)).resumable).toBe(false);
  });

  it('answers 404 for an unknown session', async () => {
    await expect(getSession('00000000-0000-4000-8000-000000000777')).rejects.toMatchObject({ status: 404 });
  });
});
