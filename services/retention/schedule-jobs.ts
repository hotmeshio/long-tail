import { randomUUID } from 'crypto';
import { Virtual } from '@hotmeshio/hotmesh';

import { getConnection } from '../../lib/db';
import { loggerRegistry } from '../../lib/logger';

import { RETENTION_LOG, SCHEDULE_CRON_ID_PREFIX, SCHEDULE_CRON_TOPIC } from './constants';

type TickHandler = (jobId: string) => Promise<void>;

let tickHandler: TickHandler | null = null;
let workerRegistered = false;

/** Set what a cron tick does. Wired once at startup and by the first arm. */
export function onScheduleTick(handler: TickHandler): void {
  tickHandler = handler;
}

export function newScheduleJobId(): string {
  return `${SCHEDULE_CRON_ID_PREFIX}-${randomUUID()}`;
}

async function runTick(): Promise<void> {
  const { workflowId: jobId } = Virtual.getContext();
  if (!tickHandler) {
    loggerRegistry.warn(RETENTION_LOG.SCHEDULE_TICK_SKIPPED, { jobId, reason: 'no handler' });
    return;
  }
  await tickHandler(jobId);
}

/** Arm a cron job. The first arm in this process also registers the tick worker. */
export async function armScheduleJob(jobId: string, cron: string): Promise<void> {
  const register = !workerRegistered;
  await Virtual.cron({
    topic: SCHEDULE_CRON_TOPIC,
    connection: getConnection(),
    ...(register ? { callback: runTick } : {}),
    args: [],
    options: { id: jobId, interval: cron },
  });
  if (register) workerRegistered = true;
}

/** Stop a cron job for good. Only for explicit changes: replace, disable, delete. */
export async function interruptScheduleJob(jobId: string): Promise<void> {
  try {
    await Virtual.interrupt({ topic: SCHEDULE_CRON_TOPIC, connection: getConnection(), options: { id: jobId } });
  } catch (err: any) {
    loggerRegistry.warn(RETENTION_LOG.CRON_INTERRUPT_FAILED, { jobId, error: err?.message });
  }
}

/** Forget the worker registration. Used in tests. */
export function resetScheduleJobs(): void {
  workerRegistered = false;
  tickHandler = null;
}
