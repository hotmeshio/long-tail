import { getPool } from '../../lib/db';
import { eventRegistry } from '../../lib/events';
import { loggerRegistry } from '../../lib/logger';
import type { RetentionSchedule, RetentionScheduleEventVerb, RetentionSession } from '../../types/retention';

import { describeCadence, nextRuns } from './cadence';
import {
  RETENTION_EVENT_PREFIX, RETENTION_EVENT_SOURCE, RETENTION_LOG, SCHEDULE_EVENT, SCHEDULE_EVENT_SEGMENT,
} from './constants';
import { interruptScheduleJob } from './schedule-jobs';
import { SCHEDULE_POLICY } from './policy';
import { GET_SCHEDULE_WITH_LAST, RECORD_SCHEDULE_OUTCOME } from './sql';

const iso = (value: Date | string | null | undefined): string | null =>
  value == null ? null : new Date(value).toISOString();

export function rowToSchedule(row: any, now: Date = new Date()): RetentionSchedule {
  return {
    id: row.id,
    name: row.name,
    appId: row.app_id,
    scope: row.scope,
    cron: row.cron,
    cadence: describeCadence(row.cron).label,
    maxRowsPerRun: Number(row.max_rows_per_run),
    pacing: row.pacing,
    enabled: row.enabled === true,
    sourceSessionId: row.source_session_id ?? null,
    lastSessionId: row.last_session_id ?? null,
    lastStatus: row.last_status ?? null,
    lastRunAt: iso(row.last_run_at),
    nextRunAt: row.enabled ? (nextRuns(row.cron, 1, now)[0] ?? null) : null,
    consecutiveFailures: Number(row.consecutive_failures ?? 0),
    createdBy: row.created_by,
    createdAt: iso(row.created_at)!,
    updatedAt: iso(row.updated_at)!,
  };
}

export function publishScheduleEvent(schedule: RetentionSchedule, verb: RetentionScheduleEventVerb): void {
  void eventRegistry.publish({
    type: `${RETENTION_EVENT_PREFIX}.${SCHEDULE_EVENT_SEGMENT}.${schedule.id}.${verb}`,
    source: RETENTION_EVENT_SOURCE,
    timestamp: schedule.updatedAt,
    data: schedule as unknown as Record<string, unknown>,
  }).catch(() => {});
}

export async function loadSchedule(id: string): Promise<RetentionSchedule | null> {
  const { rows } = await getPool().query(GET_SCHEDULE_WITH_LAST, [id]);
  return rows[0] ? rowToSchedule(rows[0]) : null;
}

/**
 * Record what a fire produced: the last session and the failure streak.
 * At the failure limit the schedule turns itself off and its cron job stops.
 */
export async function recordScheduleOutcome(scheduleId: string, session: RetentionSession): Promise<void> {
  const { rows } = await getPool().query(RECORD_SCHEDULE_OUTCOME, [
    scheduleId, session.id, session.status, SCHEDULE_POLICY.failureLimit,
  ]);
  const row = rows[0];
  if (!row) return;
  const disabled = row.was_enabled === true && row.enabled === false;
  if (disabled && row.replaced_job_id) await interruptScheduleJob(row.replaced_job_id);
  const schedule = await loadSchedule(scheduleId);
  if (!schedule) return;
  if (disabled) {
    loggerRegistry.warn(RETENTION_LOG.SCHEDULE_DISABLED, { scheduleId, failures: schedule.consecutiveFailures });
    publishScheduleEvent(schedule, SCHEDULE_EVENT.DISABLED);
  } else {
    publishScheduleEvent(schedule, SCHEDULE_EVENT.UPDATED);
  }
}
