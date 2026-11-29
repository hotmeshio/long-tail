import type { LTRetentionConfig, RetentionTarget } from '../../types/retention';

import { RUN_ORDER } from './constants';

/** The general minimum: completed jobs and processed messages. */
export const DEFAULT_MINIMUM_RETENTION_DAYS = 30;
export const MAX_MINIMUM_RETENTION_DAYS = 3650;

/** Each target's minimum when the start config leaves it out. Escalations are the audit record, so they keep longer. */
export const DEFAULT_MINIMUMS_BY_TARGET: Readonly<Record<RetentionTarget, number>> = {
  engine_streams: DEFAULT_MINIMUM_RETENTION_DAYS,
  worker_streams: DEFAULT_MINIMUM_RETENTION_DAYS,
  jobs: DEFAULT_MINIMUM_RETENTION_DAYS,
  escalations: 90,
};

function defaults(): Record<RetentionTarget, number> {
  return Object.fromEntries(RUN_ORDER.map((t) => [t, DEFAULT_MINIMUMS_BY_TARGET[t]])) as Record<RetentionTarget, number>;
}

let minimums = defaults();

/**
 * Read the deployment's minimums from the start config. Throws on an unknown
 * target or a value outside 0 to 3650 whole days, so a typo fails startup
 * instead of silently keeping the default.
 */
export function configureRetentionMinimums(config?: LTRetentionConfig['minimumRetentionDays']): Record<RetentionTarget, number> {
  const next = defaults();
  for (const [key, value] of Object.entries(config ?? {})) {
    if (!(RUN_ORDER as readonly string[]).includes(key)) {
      throw new Error(`retention.minimumRetentionDays.${key} is not a retention target; use ${RUN_ORDER.join(', ')}`);
    }
    if (!Number.isInteger(value) || value < 0 || value > MAX_MINIMUM_RETENTION_DAYS) {
      throw new Error(
        `retention.minimumRetentionDays.${key} must be a whole number of days from 0 to ${MAX_MINIMUM_RETENTION_DAYS}; received ${value}`,
      );
    }
    next[key as RetentionTarget] = value;
  }
  minimums = next;
  return { ...minimums };
}

/** The youngest age, in days, a cleanup may reach for a target. */
export function minimumRetentionDays(target: RetentionTarget): number {
  return minimums[target];
}

/** Restore the defaults (tests). */
export function resetRetentionMinimums(): void {
  minimums = defaults();
}
