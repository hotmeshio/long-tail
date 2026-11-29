import type { RetentionPacing, RetentionTarget } from '../../types/retention';

import { ASSUMED_ATTRIBUTES_PER_JOB, INITIAL_BATCH, MAX_BATCH } from './constants';
import { carriesAttributes } from './policy';

/** Largest batch the row budget allows: jobs count their attribute rows. */
export function budgetCap(target: RetentionTarget, pacing: RetentionPacing, attributesPerJob: number | null): number {
  if (!carriesAttributes(target)) return Math.max(1, Math.min(MAX_BATCH.streams, pacing.maxRowsPerBatch));
  const perJob = attributesPerJob ?? ASSUMED_ATTRIBUTES_PER_JOB;
  return Math.max(1, Math.min(MAX_BATCH.jobs, Math.floor(pacing.maxRowsPerBatch / (1 + perJob))));
}

export function initialBatch(target: RetentionTarget, cap: number): number {
  return Math.min(cap, carriesAttributes(target) ? INITIAL_BATCH.jobs : INITIAL_BATCH.streams);
}

/**
 * Next batch size from the last batch's time: halve when slow, grow by half
 * when quick, hold otherwise. Never above the cap, never below one.
 */
export function nextBatchSize(current: number, lastMs: number, targetMs: number, cap: number): number {
  if (lastMs > targetMs * 1.5) return Math.max(1, Math.floor(current / 2));
  if (lastMs < targetMs * 0.6) return Math.max(1, Math.min(cap, Math.ceil(current * 1.5)));
  return Math.max(1, Math.min(cap, current));
}

export function halveBatch(current: number): number {
  return Math.max(1, Math.floor(current / 2));
}

export function restMs(lastMs: number, pacing: RetentionPacing): number {
  return Math.max(0, Math.round(lastMs * pacing.restRatio));
}

/** Mean attribute rows per job, blended over every batch so far. */
export function attributesPerJob(jobsDeleted: number, attributesDeleted: number): number | null {
  return jobsDeleted > 0 ? attributesDeleted / jobsDeleted : null;
}
