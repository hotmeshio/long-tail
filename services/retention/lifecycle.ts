import { getPool } from '../../lib/db';
import { loggerRegistry } from '../../lib/logger';

import { RETENTION_LOG } from './constants';
import { armScheduleJob, interruptScheduleJob, newScheduleJobId } from './schedule-jobs';
import { interruptLocalSession, settleInterrupted } from './sessions';
import { LIST_ENABLED_SCHEDULES, RECORD_SCHEDULE_JOB } from './sql';

/**
 * Startup: settle sessions whose runner is gone, and arm every enabled
 * schedule. Re-arming a recorded job is a no-op that registers this
 * process as a tick worker. Nothing runs when no schedule exists.
 */
export async function connectRetention(): Promise<void> {
  await settleInterrupted();
  const { rows } = await getPool().query(LIST_ENABLED_SCHEDULES);
  for (const row of rows) {
    if (row.cron_job_id) {
      await armScheduleJob(row.cron_job_id, row.cron);
      continue;
    }
    const jobId = newScheduleJobId();
    await armScheduleJob(jobId, row.cron);
    const recorded = await getPool().query(RECORD_SCHEDULE_JOB, [row.id, jobId, null]);
    if (!recorded.rows.length) await interruptScheduleJob(jobId);
  }
  if (rows.length) loggerRegistry.info(RETENTION_LOG.SCHEDULES_ARMED, { count: rows.length });
}

/** Shutdown: leave a session this process runs interrupted, ready to resume. Cron jobs stay armed. */
export async function disconnectRetention(): Promise<void> {
  await interruptLocalSession();
}
