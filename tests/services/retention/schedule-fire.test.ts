import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

vi.mock('@hotmeshio/hotmesh', async () => {
  const h = await import('../../helpers/retention-harness');
  return { DBA: h.dba, Virtual: h.virtual };
});
vi.mock('../../../lib/db', async () => (await import('../../helpers/retention-harness')).db);

import { eventRegistry } from '../../../lib/events';
import { InMemoryEventAdapter } from '../../../lib/events/memory';
import { capTargets, fireSchedule, handleScheduleTick } from '../../../services/retention/schedule-fire';
import { recordScheduleOutcome } from '../../../services/retention/schedule-outcome';
import { DEFAULT_PACING } from '../../../services/retention/policy';
import { configureRetentionMinimums, resetRetentionMinimums } from '../../../services/retention/minimums';
import { survey, targetSurvey } from '../../helpers/retention-fixtures';
import { dba, installTables, resetHarness, settle, tables, virtual } from '../../helpers/retention-harness';

const OWNER = '00000000-0000-4000-8000-0000000000e1';
const events = new InMemoryEventAdapter();
eventRegistry.register(events);

function seedSchedule(overrides: Record<string, unknown> = {}) {
  const row = {
    id: '00000000-0000-4000-8000-0000000000b1', name: 'nightly', app_id: 'durable', cron: '0 8 * * *',
    scope: [{ target: 'engine_streams', olderThan: { amount: 30, unit: 'days' }, includeDeadLettered: false }, { target: 'jobs', olderThan: { amount: 90, unit: 'days' } }],
    max_rows_per_run: 250_000, pacing: DEFAULT_PACING, enabled: true, cron_job_id: 'lt-retention-job-1',
    source_session_id: null, last_session_id: null, consecutive_failures: 0, created_by: OWNER,
    created_at: new Date(), updated_at: new Date(), ...overrides,
  };
  tables.schedules.set(row.id, row);
  return row;
}

function surveyWith(engine: number, jobs: number, perJob = 9) {
  dba.surveyRetention.mockImplementation(async ({ criteria }: any) => survey(criteria.map((c: any) => targetSurvey({
    target: c.target, before: c.before, asOf: c.asOf, eligible: c.target === 'jobs' ? jobs : engine,
    attributes: c.target === 'jobs' ? { rows: jobs * perJob, exact: true, perJob, sampled: jobs } : undefined,
  }))));
}

const finished = () => events.events.some((e) => /session\..*\.(completed|failed)$/.test(e.type));

beforeEach(() => {
  resetHarness();
  resetRetentionMinimums();
  events.clear();
});
afterAll(() => eventRegistry.clear());

describe('retention schedule fires', () => {
  it('caps planned rows across targets in run order, jobs costing their attributes', () => {
    const resolved = [
      { target: 'engine_streams' as const, before: 'a', includeDeadLettered: false },
      { target: 'jobs' as const, before: 'b', includeDeadLettered: false },
    ];
    const found = survey([
      targetSurvey({ target: 'engine_streams', eligible: 600 }),
      targetSurvey({ target: 'jobs', eligible: 500, attributes: { rows: 4_500, exact: true, perJob: 9, sampled: 500 } }),
    ]);
    expect(capTargets(resolved, found, 1_000)).toEqual({ engine_streams: 600, jobs: 40 });
    expect(capTargets(resolved, found, 100)).toEqual({ engine_streams: 100, jobs: 0 });
  });

  it('counts an escalation as one row toward the cap, after jobs', () => {
    const resolved = [
      { target: 'jobs' as const, before: 'b', includeDeadLettered: false },
      { target: 'escalations' as const, before: 'c', includeDeadLettered: false },
    ];
    const found = survey([
      targetSurvey({ target: 'jobs', eligible: 10, attributes: { rows: 90, exact: true, perJob: 9, sampled: 10 } }),
      targetSurvey({ target: 'escalations', eligible: 500 }),
    ]);
    expect(capTargets(resolved, found, 400)).toEqual({ jobs: 10, escalations: 300 });
  });

  it('runs a scheduled session as the owner, oldest first within the cap', async () => {
    const schedule = seedSchedule({ max_rows_per_run: 1_000 });
    surveyWith(600, 500);
    installTables({ engine_streams: 600, jobs: 500 }, { attributesPerJob: 9 });
    const session = await fireSchedule(schedule);
    expect(session).toMatchObject({ kind: 'scheduled', scheduleId: schedule.id, startedBy: OWNER, totals: { planned: 640 } });
    await settle(finished);
    await settle(() => schedule.last_session_id === session.id);
    expect(tables.sessions.get(session.id)).toMatchObject({ status: 'completed', deleted: 640 });
    expect(schedule.consecutive_failures).toBe(0);
    expect(events.events.some((e) => e.type === `system.maintenance.retention.schedule.${schedule.id}.fired`)).toBe(true);
  });

  it('records a skip when another session holds the singleton', async () => {
    const schedule = seedSchedule();
    surveyWith(10, 0);
    tables.lockAvailable = false;
    const session = await fireSchedule(schedule);
    expect(session).toMatchObject({ status: 'skipped', pauseReason: 'another session was active', kind: 'scheduled' });
    expect(schedule.last_session_id).toBe(session.id);
    expect(schedule.consecutive_failures).toBe(0);
  });

  it('records a skip when nothing is in scope', async () => {
    const schedule = seedSchedule();
    surveyWith(0, 0);
    const session = await fireSchedule(schedule);
    expect(session).toMatchObject({ status: 'skipped', pauseReason: 'nothing in scope' });
  });

  it('records a failure when planning fails, and turns off at the limit, stopping its job', async () => {
    const schedule = seedSchedule({ consecutive_failures: 2 });
    dba.surveyRetention.mockRejectedValue(new Error('survey timed out'));
    const session = await fireSchedule(schedule);
    expect(session).toMatchObject({ status: 'failed', error: 'survey timed out' });
    expect(schedule).toMatchObject({ enabled: false, cron_job_id: null, consecutive_failures: 3 });
    expect(virtual.interrupt).toHaveBeenCalledWith(expect.objectContaining({ options: { id: 'lt-retention-job-1' } }));
    expect(events.events.some((e) => e.type === `system.maintenance.retention.schedule.${schedule.id}.disabled`)).toBe(true);
  });

  it('resets the failure streak on a completed session', async () => {
    const schedule = seedSchedule({ consecutive_failures: 2 });
    await recordScheduleOutcome(schedule.id, { id: '00000000-0000-4000-8000-0000000000c9', status: 'completed' } as any);
    expect(schedule).toMatchObject({ consecutive_failures: 0, enabled: true });
  });

  it('fires only for the job a schedule runs under now', async () => {
    const schedule = seedSchedule();
    surveyWith(0, 0);
    await handleScheduleTick('lt-retention-old-job');
    expect(dba.surveyRetention).not.toHaveBeenCalled();
    await handleScheduleTick(schedule.cron_job_id);
    await settle(() => tables.sessions.size === 1);
    expect([...tables.sessions.values()][0]).toMatchObject({ status: 'skipped', schedule_id: schedule.id });
  });

  it('skips, without counting a failure, a schedule whose ages sit inside the minimum', async () => {
    configureRetentionMinimums({ jobs: 120 });
    const schedule = seedSchedule();
    const session = await fireSchedule(schedule);
    expect(session).toMatchObject({ status: 'skipped', kind: 'scheduled' });
    expect(session.pauseReason).toMatch(/120-day minimum retention/);
    expect(tables.schedules.get(schedule.id)).toMatchObject({ consecutive_failures: 0, enabled: true });
    expect(dba.surveyRetention).not.toHaveBeenCalled();
  });
});
