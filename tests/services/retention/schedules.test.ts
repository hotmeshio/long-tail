import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

vi.mock('@hotmeshio/hotmesh', async () => {
  const h = await import('../../helpers/retention-harness');
  return { DBA: h.dba, Virtual: h.virtual };
});
vi.mock('../../../lib/db', async () => (await import('../../helpers/retention-harness')).db);

import { eventRegistry } from '../../../lib/events';
import { InMemoryEventAdapter } from '../../../lib/events/memory';
import { clearAppsCache } from '../../../services/retention/apps';
import { resetScheduleJobs } from '../../../services/retention/schedule-jobs';
import {
  createSchedule, deleteSchedule, listSchedules, previewSchedule, updateSchedule,
} from '../../../services/retention/schedules';
import { dba, resetHarness, tables, virtual } from '../../helpers/retention-harness';

const actor = { userId: '00000000-0000-4000-8000-0000000000e1' };
const SESSION = '00000000-0000-4000-8000-0000000000a1';
const events = new InMemoryEventAdapter();
eventRegistry.register(events);

const scope = [{ target: 'jobs' as const, olderThan: { amount: 90, unit: 'days' as const } }];
const request = { appId: 'durable', scope, cron: '0 8 * * *', confirm: 'SCHEDULE durable DAILY' };
const armedIds = () => virtual.cron.mock.calls.map((c: any[]) => c[0].options.id);
const interruptedIds = () => virtual.interrupt.mock.calls.map((c: any[]) => c[0].options.id);

beforeEach(() => {
  resetHarness();
  resetScheduleJobs();
  clearAppsCache();
  events.clear();
  dba.discoverRetentionApps.mockResolvedValue([{ schema: 'durable', tables: ['jobs', 'engine_streams', 'worker_streams'] }]);
});
afterAll(() => eventRegistry.clear());

describe('retention schedules', () => {
  it('previews cadence, next runs and the phrase for a valid draft', async () => {
    const preview = await previewSchedule(request);
    expect(preview).toMatchObject({ cadence: 'Daily at 08:00 UTC', confirmPhrase: 'SCHEDULE durable DAILY', maxRowsPerRun: 250_000, problems: [] });
    expect(preview.nextRuns).toHaveLength(3);
  });

  it('lists every problem with a draft', async () => {
    const preview = await previewSchedule({
      appId: 'nowhere', cron: '*/10 * * * *', maxRowsPerRun: 5, confirm: '',
      scope: [{ target: 'jobs', olderThan: { amount: 3, unit: 'days' } }, { target: 'jobs', olderThan: { amount: 90, unit: 'days' } }],
    });
    expect(preview.problems.join(' | ')).toMatch(/no jobs or stream tables/);
    expect(preview.problems.join(' | ')).toMatch(/listed twice|lists a target twice/);
    expect(preview.problems.join(' | ')).toMatch(/30-day minimum retention/);
    expect(preview.problems.join(' | ')).toMatch(/more often than hourly/);
    expect(preview.problems.join(' | ')).toMatch(/maxRowsPerRun/);
  });

  it('requires the phrase, then arms a job and records it', async () => {
    await expect(createSchedule({ ...request, confirm: 'yes' }, actor)).rejects.toMatchObject({ status: 422 });
    expect(virtual.cron).not.toHaveBeenCalled();
    const schedule = await createSchedule(request, actor);
    expect(schedule).toMatchObject({ enabled: true, cadence: 'Daily at 08:00 UTC', name: 'durable: jobs > 90 days', createdBy: actor.userId });
    expect(tables.schedules.get(schedule.id).cron_job_id).toBe(armedIds()[0]);
    expect(events.events.at(-1)!.type).toBe(`system.maintenance.retention.schedule.${schedule.id}.created`);
  });

  it('copies scope and app from a past session', async () => {
    tables.sessions.set(SESSION, { id: SESSION, app_id: 'durable', scope: [{ target: 'engine_streams', olderThan: { amount: 30, unit: 'days' }, includeDeadLettered: false }] });
    const schedule = await createSchedule({ sessionId: SESSION, cron: '0 3 * * 0', confirm: 'SCHEDULE durable WEEKLY' }, actor);
    expect(schedule).toMatchObject({ sourceSessionId: SESSION, appId: 'durable', scope: [{ target: 'engine_streams', olderThan: { amount: 30, unit: 'days' }, includeDeadLettered: false }] });
    await expect(createSchedule({ sessionId: '00000000-0000-4000-8000-0000000000a9', cron: '0 3 * * 0', confirm: 'x' }, actor)).rejects.toMatchObject({ status: 404 });
  });

  it('re-arms on a new cadence and stops the replaced job, after the phrase', async () => {
    const schedule = await createSchedule(request, actor);
    const first = armedIds()[0];
    await expect(updateSchedule(schedule.id, { cron: '0 9 * * 1' }, actor)).rejects.toMatchObject({ status: 422 });
    const updated = await updateSchedule(schedule.id, { cron: '0 9 * * 1', confirm: 'SCHEDULE durable WEEKLY' }, actor);
    expect(updated.cadence).toBe('Weekly on Monday at 09:00 UTC');
    const second = armedIds().at(-1);
    expect(second).not.toBe(first);
    expect(tables.schedules.get(schedule.id).cron_job_id).toBe(second);
    expect(interruptedIds()).toContain(first);
    expect(interruptedIds()).not.toContain(second);
  });

  it('disables without the phrase, and needs it to enable again with a fresh job', async () => {
    const schedule = await createSchedule(request, actor);
    tables.schedules.get(schedule.id).consecutive_failures = 2;
    const disabled = await updateSchedule(schedule.id, { enabled: false }, actor);
    expect(disabled).toMatchObject({ enabled: false, nextRunAt: null });
    expect(interruptedIds()).toEqual([armedIds()[0]]);
    expect(events.events.at(-1)!.type).toMatch(/\.disabled$/);
    await expect(updateSchedule(schedule.id, { enabled: true }, actor)).rejects.toMatchObject({ status: 422 });
    const enabled = await updateSchedule(schedule.id, { enabled: true, confirm: 'SCHEDULE durable DAILY' }, actor);
    expect(enabled).toMatchObject({ enabled: true, consecutiveFailures: 0 });
    expect(tables.schedules.get(schedule.id).cron_job_id).toBe(armedIds().at(-1));
  });

  it('renames and re-paces without the phrase or a new job', async () => {
    const schedule = await createSchedule(request, actor);
    const updated = await updateSchedule(schedule.id, { name: 'nightly jobs', pacing: { restRatio: 3 } }, actor);
    expect(updated).toMatchObject({ name: 'nightly jobs', pacing: { restRatio: 3 } });
    expect(virtual.cron).toHaveBeenCalledTimes(1);
    expect(virtual.interrupt).not.toHaveBeenCalled();
  });

  it('deletes a schedule and stops its job; a second delete is 404', async () => {
    const schedule = await createSchedule(request, actor);
    await deleteSchedule(schedule.id, actor);
    expect(interruptedIds()).toEqual([armedIds()[0]]);
    await expect(deleteSchedule(schedule.id, actor)).rejects.toMatchObject({ status: 404 });
    await expect(updateSchedule(schedule.id, { name: 'x' }, actor)).rejects.toMatchObject({ status: 404 });
  });

  it('lists schedules with their next run', async () => {
    await createSchedule(request, actor);
    const [listed] = await listSchedules();
    expect(listed.nextRunAt).toMatch(/T08:00:00.000Z$/);
    expect(listed.lastStatus).toBeNull();
  });
});
