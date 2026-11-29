import { DBA } from '@hotmeshio/hotmesh';

import { getPool } from '../../lib/db';
import type { RetentionOverviewResponse } from '../../types/retention';

import { assertKnownApp, discoverApps } from './apps';
import { nextRuns } from './cadence';
import { DEFAULT_APP_ID } from './policy';
import { getActiveSession } from './session-store';
import { settleInterrupted } from './sessions';
import { LIST_ENABLED_SCHEDULES, SCHEDULE_COUNTS } from './sql';

/** The soonest fire time across enabled schedules. */
function soonest(crons: string[], now: Date): string | null {
  const times = crons.map((cron) => nextRuns(cron, 1, now)[0]).filter((t): t is string => Boolean(t)).sort();
  return times[0] ?? null;
}

/** Table sizes and oldest ages for one app, the active session, and schedule counts. */
export async function getOverview(appId?: string): Promise<RetentionOverviewResponse> {
  const apps = await discoverApps();
  const target = appId || (apps.some((a) => a.schema === DEFAULT_APP_ID) ? DEFAULT_APP_ID : apps[0]?.schema ?? DEFAULT_APP_ID);
  await settleInterrupted();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await assertKnownApp(target, client);
    const overview = await DBA.readRetentionOverview({ appId: target, client: client as any });
    const [active, counts, enabled] = await Promise.all([
      getActiveSession(),
      pool.query(SCHEDULE_COUNTS),
      pool.query(LIST_ENABLED_SCHEDULES),
    ]);
    return {
      overview,
      active,
      schedules: {
        total: Number(counts.rows[0]?.total ?? 0),
        enabled: Number(counts.rows[0]?.enabled ?? 0),
        nextRunAt: soonest(enabled.rows.map((r: any) => r.cron), new Date()),
      },
    };
  } finally {
    client.release();
  }
}
