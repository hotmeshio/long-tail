import { getPool } from '../../lib/db';
import { loggerRegistry } from '../../lib/logger';
import type {
  RetentionPacing,
  RetentionSchedule,
  RetentionSchedulePatch,
  RetentionSchedulePreview,
  RetentionScheduleRequest,
  RetentionScopeTarget,
  RetentionSession,
} from '../../types/retention';

import { discoverApps } from './apps';
import { cronProblems, describeCadence, nextRuns } from './cadence';
import { PREVIEW_RUNS, RETENTION_LOG, SCHEDULE_EVENT, SCHEDULE_LOCK_CLASS } from './constants';
import { RetentionError } from './errors';
import { confirmMatches } from './plan-token';
import { RUN_ORDER } from './constants';
import { SCHEDULE_POLICY, resolvePacing, resolveScope } from './policy';
import { fireSchedule } from './schedule-fire';
import { armScheduleJob, interruptScheduleJob, newScheduleJobId } from './schedule-jobs';
import { loadSchedule, publishScheduleEvent, rowToSchedule } from './schedule-outcome';
import { getSessionRow } from './session-store';
import { DELETE_SCHEDULE, GET_SCHEDULE, INSERT_SCHEDULE, LIST_SCHEDULES, UPDATE_SCHEDULE } from './sql';
import type { RetentionActor } from './types';

interface Draft {
  name: string;
  appId: string;
  scope: RetentionScopeTarget[];
  cron: string;
  maxRowsPerRun: number;
  pacing: RetentionPacing;
}

const TARGET_NAMES: Record<string, string> = { jobs: 'jobs', worker_streams: 'worker messages', engine_streams: 'engine messages' };

export function scheduleName(appId: string, scope: RetentionScopeTarget[]): string {
  const parts = scope.map((s) => `${TARGET_NAMES[s.target] ?? s.target} > ${s.olderThan.amount} ${s.olderThan.unit}`);
  return `${appId}: ${parts.join(', ')}`;
}

export function schedulePhrase(appId: string, cron: string): string {
  return `SCHEDULE ${appId} ${describeCadence(cron).kind}`;
}

/** Every problem with a draft: scope, floors, cron, row cap, app. Empty when it can be saved. */
async function draftProblems(draft: Draft, now: Date): Promise<string[]> {
  const problems: string[] = [];
  const apps = await discoverApps();
  if (!apps.some((a) => a.schema === draft.appId)) problems.push(`appId ${draft.appId} has no jobs or stream tables`);
  if (!Array.isArray(draft.scope) || draft.scope.length === 0) problems.push('scope must list at least one target');
  else {
    if (new Set(draft.scope.map((s) => s.target)).size !== draft.scope.length) problems.push('scope lists a target twice');
    for (const entry of draft.scope) {
      try {
        resolveScope(draft.appId, [entry], now);
      } catch (err: any) {
        problems.push(err?.message ?? String(err));
      }
    }
  }
  problems.push(...cronProblems(draft.cron));
  const bounds = SCHEDULE_POLICY.maxRowsPerRun;
  if (!Number.isInteger(draft.maxRowsPerRun) || draft.maxRowsPerRun < bounds.min || draft.maxRowsPerRun > bounds.max) {
    problems.push(`maxRowsPerRun is a whole number from ${bounds.min} to ${bounds.max}`);
  }
  return problems;
}

function orderScope(scope: RetentionScopeTarget[]): RetentionScopeTarget[] {
  return [...scope].sort((a, b) => RUN_ORDER.indexOf(a.target) - RUN_ORDER.indexOf(b.target));
}

/** The draft a request describes: from a past session's scope, or an explicit app and scope. */
async function draftFrom(request: RetentionScheduleRequest): Promise<Draft> {
  let appId = request.appId;
  let scope = request.scope;
  if (request.sessionId) {
    const session = await getSessionRow(request.sessionId);
    if (!session) throw new RetentionError(404, `session ${request.sessionId} not found`);
    appId = session.app_id;
    scope = session.scope;
  }
  if (!appId || !Array.isArray(scope)) throw new RetentionError(400, 'give a sessionId, or an appId and scope');
  const ordered = orderScope(scope);
  return {
    name: request.name?.trim() || scheduleName(appId, ordered),
    appId,
    scope: ordered,
    cron: typeof request.cron === 'string' ? request.cron.trim() : request.cron,
    maxRowsPerRun: request.maxRowsPerRun ?? SCHEDULE_POLICY.maxRowsPerRun.default,
    pacing: resolvePacing(request.pacing),
  };
}

function toPreview(draft: Draft, problems: string[], now: Date): RetentionSchedulePreview {
  const valid = cronProblems(draft.cron).length === 0;
  return {
    appId: draft.appId,
    scope: draft.scope,
    cron: draft.cron,
    cadence: valid ? describeCadence(draft.cron).label : '',
    nextRuns: valid ? nextRuns(draft.cron, PREVIEW_RUNS, now) : [],
    maxRowsPerRun: draft.maxRowsPerRun,
    confirmPhrase: schedulePhrase(draft.appId, valid ? draft.cron : ''),
    problems,
  };
}

export async function previewSchedule(request: RetentionScheduleRequest): Promise<RetentionSchedulePreview> {
  const now = new Date();
  const draft = await draftFrom(request);
  return toPreview(draft, await draftProblems(draft, now), now);
}

/** Refuse a draft with problems, or one whose phrase was not typed. */
async function assertSavable(draft: Draft, confirm: unknown): Promise<void> {
  const problems = await draftProblems(draft, new Date());
  if (problems.length) throw new RetentionError(422, problems.join('; '));
  const phrase = schedulePhrase(draft.appId, draft.cron);
  if (!confirmMatches(confirm, phrase)) throw new RetentionError(422, `type "${phrase}" to save this schedule`);
}

export async function createSchedule(request: RetentionScheduleRequest, actor: RetentionActor): Promise<RetentionSchedule> {
  // 1. Validate and confirm
  const draft = await draftFrom(request);
  await assertSavable(draft, request.confirm);

  // 2. Arm the cron job, then record it; a job never recorded skips its ticks
  const jobId = newScheduleJobId();
  await armScheduleJob(jobId, draft.cron);
  let row: any;
  try {
    const { rows } = await getPool().query(INSERT_SCHEDULE, [
      draft.name, draft.appId, JSON.stringify(draft.scope), draft.cron, draft.maxRowsPerRun,
      JSON.stringify(draft.pacing), jobId, request.sessionId ?? null, actor.userId,
    ]);
    row = rows[0];
  } catch (err) {
    await interruptScheduleJob(jobId);
    throw err;
  }
  const schedule = rowToSchedule(row);
  loggerRegistry.info(RETENTION_LOG.SCHEDULE_CREATED, { scheduleId: schedule.id, by: actor.userId, cron: draft.cron, scope: draft.scope });
  publishScheduleEvent(schedule, SCHEDULE_EVENT.CREATED);
  return schedule;
}

/** Whether a patch changes what a schedule deletes or when. Those changes need the phrase. */
function needsConfirm(current: any, next: Draft & { enabled: boolean }): boolean {
  return JSON.stringify(current.scope) !== JSON.stringify(next.scope)
    || current.cron !== next.cron
    || Number(current.max_rows_per_run) !== next.maxRowsPerRun
    || (!current.enabled && next.enabled);
}

/**
 * Change a schedule under its lock. A new cadence, or enabling, arms a fresh
 * job; the replaced job stops after the commit. Disabling stops the job.
 */
export async function updateSchedule(id: string, patch: RetentionSchedulePatch, actor: RetentionActor): Promise<RetentionSchedule> {
  const client = await getPool().connect();
  let saved: any;
  let armed: string | null = null;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [SCHEDULE_LOCK_CLASS, id]);
    const { rows } = await client.query(`${GET_SCHEDULE} FOR UPDATE`, [id]);
    const current = rows[0];
    if (!current) throw new RetentionError(404, `schedule ${id} not found`);

    // 1. Merge and validate
    const next = {
      name: patch.name?.trim() || current.name,
      appId: current.app_id,
      scope: patch.scope ? orderScope(patch.scope) : current.scope,
      cron: patch.cron?.trim() ?? current.cron,
      maxRowsPerRun: patch.maxRowsPerRun ?? Number(current.max_rows_per_run),
      pacing: patch.pacing ? resolvePacing({ ...current.pacing, ...patch.pacing }) : current.pacing,
      enabled: patch.enabled ?? current.enabled,
    };
    if (next.enabled || patch.scope || patch.cron || patch.maxRowsPerRun !== undefined) {
      if (needsConfirm(current, next)) await assertSavable(next, patch.confirm);
      else if (next.enabled) {
        const problems = await draftProblems(next, new Date());
        if (problems.length) throw new RetentionError(422, problems.join('; '));
      }
    }

    // 2. Arm when the job must change, then save
    const rearm = next.enabled && (!current.enabled || next.cron !== current.cron || !current.cron_job_id);
    if (rearm) {
      armed = newScheduleJobId();
      await armScheduleJob(armed, next.cron);
    }
    const jobId = next.enabled ? (armed ?? current.cron_job_id) : null;
    const result = await client.query(UPDATE_SCHEDULE, [
      id, next.name, JSON.stringify(next.scope), next.cron, next.maxRowsPerRun, JSON.stringify(next.pacing), next.enabled, jobId,
    ]);
    saved = result.rows[0];
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (armed) await interruptScheduleJob(armed);
    throw err;
  } finally {
    client.release();
  }

  // 3. Stop the job this change replaced
  if (saved.replaced_job_id && saved.replaced_job_id !== saved.cron_job_id) await interruptScheduleJob(saved.replaced_job_id);
  const schedule = (await loadSchedule(id))!;
  loggerRegistry.info(RETENTION_LOG.SCHEDULE_UPDATED, { scheduleId: id, by: actor.userId, enabled: schedule.enabled, cron: schedule.cron });
  publishScheduleEvent(schedule, schedule.enabled ? SCHEDULE_EVENT.UPDATED : SCHEDULE_EVENT.DISABLED);
  return schedule;
}

export async function deleteSchedule(id: string, actor: RetentionActor): Promise<RetentionSchedule> {
  const { rows } = await getPool().query(DELETE_SCHEDULE, [id]);
  if (!rows[0]) throw new RetentionError(404, `schedule ${id} not found`);
  if (rows[0].cron_job_id) await interruptScheduleJob(rows[0].cron_job_id);
  const schedule = rowToSchedule(rows[0]);
  loggerRegistry.info(RETENTION_LOG.SCHEDULE_DELETED, { scheduleId: id, by: actor.userId });
  publishScheduleEvent(schedule, SCHEDULE_EVENT.DELETED);
  return schedule;
}

export async function listSchedules(): Promise<RetentionSchedule[]> {
  const now = new Date();
  const { rows } = await getPool().query(LIST_SCHEDULES);
  return rows.map((row: any) => rowToSchedule(row, now));
}

/** Fire a schedule now, through the same path a cron tick takes. */
export async function runScheduleNow(id: string, actor: RetentionActor): Promise<RetentionSession> {
  const { rows } = await getPool().query(GET_SCHEDULE, [id]);
  if (!rows[0]) throw new RetentionError(404, `schedule ${id} not found`);
  loggerRegistry.info(RETENTION_LOG.SCHEDULE_FIRED, { scheduleId: id, by: actor.userId, trigger: 'run-now' });
  return fireSchedule(rows[0]);
}
