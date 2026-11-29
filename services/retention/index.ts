import type { RetentionPolicy } from '../../types/retention';

import { discoverApps } from './apps';
import { signingReady } from './plan-token';
import { buildPolicy } from './policy';
import { handleScheduleTick } from './schedule-fire';
import { onScheduleTick } from './schedule-jobs';

onScheduleTick(handleScheduleTick);

export { createPlan } from './planner';
export { startSession, listSessions, getSession, commandSession, isSessionCommand, settleInterrupted } from './sessions';
export { previewSchedule, createSchedule, updateSchedule, deleteSchedule, listSchedules, runScheduleNow } from './schedules';
export { getOverview } from './overview';
export { connectRetention, disconnectRetention } from './lifecycle';
export { RetentionError } from './errors';
export { floorDays, resolvePacing, resolvePlanTargets, DEFAULT_PACING, GUARDRAIL_LIMITS, PACING_BOUNDS, SCHEDULE_POLICY } from './policy';

/** Floors, pacing and schedule bounds, guardrails and the app schemas a plan may target. */
export async function getPolicy(): Promise<RetentionPolicy> {
  return buildPolicy(await discoverApps(), signingReady());
}
export { configureRetentionMinimums, minimumRetentionDays, DEFAULT_MINIMUM_RETENTION_DAYS } from './minimums';
export { RetentionMinimumError } from './errors';
