import { randomUUID } from 'crypto';
import { DBA, type Types } from '@hotmeshio/hotmesh';

import { connectDedicatedClient, getPool } from '../../lib/db';
import { loggerRegistry } from '../../lib/logger';
import type { RetentionSession, RetentionTarget } from '../../types/retention';

import { ASSUMED_ATTRIBUTES_PER_JOB, RETENTION_LOG, SCHEDULE_EVENT, SESSION_EVENT, SESSION_KIND, SESSION_STATUS, SKIP_REASON } from './constants';
import { RetentionError, RetentionMinimumError } from './errors';
import { buildPayload, databaseNow } from './planner';
import { planIdFor, type PlanPayload } from './plan-token';
import { carriesAttributes, criteriaFor, resolveScope, type ResolvedTarget } from './policy';
import { RetentionRunner } from './runner';
import { loadSchedule, publishScheduleEvent, recordScheduleOutcome } from './schedule-outcome';
import { insertSession } from './session-store';
import { initialProgress, publishSessionEvent } from './session-state';
import { GET_SCHEDULE_BY_JOB } from './sql';

/**
 * Planned rows per target under a row budget, in run order, oldest first.
 * A job costs one row plus its attribute rows.
 */
export function capTargets(resolved: ResolvedTarget[], survey: Types.RetentionSurvey, maxRows: number): Partial<Record<RetentionTarget, number>> {
  const caps: Partial<Record<RetentionTarget, number>> = {};
  let budget = maxRows;
  for (const { target } of resolved) {
    const found = survey.targets.find((t) => t.target === target);
    const eligible = found?.eligible ?? 0;
    const cost = carriesAttributes(target) ? 1 + (found?.attributes?.perJob ?? ASSUMED_ATTRIBUTES_PER_JOB) : 1;
    const planned = Math.max(0, Math.min(eligible, Math.floor(budget / cost)));
    caps[target] = planned;
    budget -= planned * cost;
  }
  return caps;
}

/** A plan for a fire that did not get far enough to survey. */
function emptyPlan(schedule: any, now: Date): PlanPayload {
  const content = {
    appId: schedule.app_id, asOf: now.toISOString(), targets: [], totalEligible: 0,
    scope: schedule.scope, summary: [], createdBy: schedule.created_by,
    createdAt: now.toISOString(), expiresAt: now.toISOString(),
  };
  return { v: 1, id: planIdFor({ ...content, createdAt: `${content.createdAt}#${randomUUID()}` }), ...content };
}

/** Record a fire that ends without running: skipped or failed. */
async function recordUnrun(schedule: any, plan: PlanPayload, status: typeof SESSION_STATUS.SKIPPED | typeof SESSION_STATUS.FAILED, reason: string): Promise<RetentionSession> {
  const session = await insertSession({
    id: randomUUID(), kind: SESSION_KIND.SCHEDULED, scheduleId: schedule.id, plan, status,
    pauseReason: status === SESSION_STATUS.SKIPPED ? reason : null,
    error: status === SESSION_STATUS.FAILED ? reason : null,
    pacing: schedule.pacing, progress: initialProgress(plan), startedBy: schedule.created_by,
  });
  loggerRegistry.info(RETENTION_LOG.SESSION_SKIPPED, { scheduleId: schedule.id, sessionId: session.id, status, reason });
  publishSessionEvent(session, status === SESSION_STATUS.SKIPPED ? SESSION_EVENT.SKIPPED : SESSION_EVENT.FAILED);
  await recordScheduleOutcome(schedule.id, session);
  return session;
}

/** Freeze the scope, survey it, and cap it to the schedule's row budget. */
async function planFire(schedule: any): Promise<PlanPayload> {
  const client = await connectDedicatedClient();
  try {
    const now = await databaseNow(client);
    const resolved = resolveScope(schedule.app_id, schedule.scope, now);
    const asOf = now.toISOString();
    const survey = await DBA.surveyRetention({
      appId: schedule.app_id, client: client as any, criteria: resolved.map((r) => criteriaFor(r, asOf)),
    });
    const caps = capTargets(resolved, survey, Number(schedule.max_rows_per_run));
    return buildPayload({
      appId: schedule.app_id, asOf, resolved, survey, scope: schedule.scope,
      actor: { userId: schedule.created_by }, now, caps,
    });
  } finally {
    await client.end();
  }
}

/**
 * One fire of a schedule: plan at the database clock, then run a scheduled
 * session. A fire while another session is active, or with nothing in scope,
 * is recorded as skipped; a fire that cannot plan is recorded as failed.
 */
export async function fireSchedule(schedule: any): Promise<RetentionSession> {
  // 1. Plan
  let plan: PlanPayload;
  try {
    plan = await planFire(schedule);
  } catch (err: any) {
    // A scope inside the deployment's minimum is skipped, not failed, so it never turns the schedule off.
    if (err instanceof RetentionMinimumError) {
      return recordUnrun(schedule, emptyPlan(schedule, new Date()), SESSION_STATUS.SKIPPED, err.message);
    }
    loggerRegistry.error(RETENTION_LOG.SCHEDULE_FIRE_FAILED, { scheduleId: schedule.id, error: err?.message });
    return recordUnrun(schedule, emptyPlan(schedule, new Date()), SESSION_STATUS.FAILED, err?.message ?? String(err));
  }
  if (plan.totalEligible === 0) return recordUnrun(schedule, plan, SESSION_STATUS.SKIPPED, SKIP_REASON.NOTHING_IN_SCOPE);

  // 2. Run, unless another session holds the singleton
  try {
    const session = await RetentionRunner.start({
      plan, pacing: schedule.pacing, kind: SESSION_KIND.SCHEDULED, scheduleId: schedule.id,
      startedBy: schedule.created_by, onFinish: (finished) => recordScheduleOutcome(schedule.id, finished),
    });
    loggerRegistry.info(RETENTION_LOG.SCHEDULE_FIRED, { scheduleId: schedule.id, sessionId: session.id, planned: plan.totalEligible });
    const fired = await loadSchedule(schedule.id);
    if (fired) publishScheduleEvent(fired, SCHEDULE_EVENT.FIRED);
    return session;
  } catch (err: any) {
    if (err instanceof RetentionError && err.status === 409) {
      return recordUnrun(schedule, plan, SESSION_STATUS.SKIPPED, SKIP_REASON.SESSION_ACTIVE);
    }
    loggerRegistry.error(RETENTION_LOG.SCHEDULE_FIRE_FAILED, { scheduleId: schedule.id, error: err?.message });
    return recordUnrun(schedule, plan, SESSION_STATUS.FAILED, err?.message ?? String(err));
  }
}

/** A cron tick: fire the enabled schedule that owns this job, in the background. */
export async function handleScheduleTick(jobId: string): Promise<void> {
  const { rows } = await getPool().query(GET_SCHEDULE_BY_JOB, [jobId]);
  if (!rows[0]) {
    loggerRegistry.debug(RETENTION_LOG.SCHEDULE_TICK_SKIPPED, { jobId, reason: 'not a current schedule job' });
    return;
  }
  void fireSchedule(rows[0]).catch((err) => {
    loggerRegistry.error(RETENTION_LOG.SCHEDULE_FIRE_FAILED, { scheduleId: rows[0].id, error: err?.message });
  });
}
