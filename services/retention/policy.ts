import type { Types } from '@hotmeshio/hotmesh';
import type {
  RetentionAgeUnit,
  RetentionGuardrailLimits,
  RetentionPacing,
  RetentionPlanRequest,
  RetentionPolicy,
  RetentionScopeTarget,
  RetentionTarget,
  RetentionTargetPolicy,
  RetentionTargetRequest,
} from '../../types/retention';

import { ATTRIBUTE_TARGETS, DURABLE_WAIT_REFERENCE, RUN_ORDER, STREAM_TARGETS } from './constants';
import { RetentionError, RetentionMinimumError } from './errors';
import { minimumRetentionDays } from './minimums';

export const PLAN_TTL_SECONDS = 900;

export const DEFAULT_APP_ID = 'durable';

export const DAY_MS = 86_400_000;
export const AGE_UNITS: readonly RetentionAgeUnit[] = ['hours', 'days', 'weeks', 'months'];

export const PACING_BOUNDS: RetentionPolicy['pacing'] = {
  targetBatchMs: { min: 50, max: 5_000, default: 300 },
  maxRowsPerBatch: { min: 1_000, max: 100_000, default: 25_000 },
  restRatio: { min: 0, max: 10, default: 1 },
  maxMinutes: { min: 1, max: 720, default: null },
};

export const DEFAULT_PACING: RetentionPacing = {
  targetBatchMs: PACING_BOUNDS.targetBatchMs.default,
  maxRowsPerBatch: PACING_BOUNDS.maxRowsPerBatch.default,
  restRatio: PACING_BOUNDS.restRatio.default,
  maxMinutes: PACING_BOUNDS.maxMinutes.default,
};

export const GUARDRAIL_LIMITS: RetentionGuardrailLimits = {
  maxReplicationLagMb: 1_024,
  maxBacklogGrowth: 2,
  maxDeadRows: 5_000_000,
};

export const SCHEDULE_POLICY: RetentionPolicy['schedules'] = {
  maxRowsPerRun: { min: 1_000, max: 5_000_000, default: 250_000 },
  failureLimit: 3,
};

/** Backlog a session tolerates above `baseline x maxBacklogGrowth`. */
export const BACKLOG_ALLOWANCE = 1_000;

const TARGET_COPY: Record<RetentionTarget, { label: string; description: string; suggestedDays: number }> = {
  jobs: {
    label: 'Completed jobs',
    description: 'Finished workflow runs and their attribute rows (step data, state, timeline).',
    suggestedDays: 90,
  },
  worker_streams: {
    label: 'Worker messages',
    description: 'Processed activity dispatch and response messages, used by execution playback.',
    suggestedDays: 90,
  },
  engine_streams: {
    label: 'Engine messages',
    description: 'Processed internal orchestration messages.',
    suggestedDays: 30,
  },
  escalations: {
    label: 'Ended escalations',
    description: 'Resolved, cancelled and expired escalation rows for this app. Pending rows and outcomes still awaiting delivery stay.',
    suggestedDays: 180,
  },
};

export function isRetentionTarget(value: unknown): value is RetentionTarget {
  return typeof value === 'string' && (RUN_ORDER as readonly string[]).includes(value);
}

export function isStreamTarget(target: RetentionTarget): boolean {
  return STREAM_TARGETS.includes(target);
}

/** True when a target's rows take attribute rows with them (jobs); every other target is one row each. */
export function carriesAttributes(target: RetentionTarget): boolean {
  return ATTRIBUTE_TARGETS.includes(target);
}

/** The SDK criteria for one resolved target, with the relay's open waits guarding escalations. */
export function criteriaFor(target: ResolvedTarget, asOf: string): Types.RetentionCriteria & { asOf: string } {
  return target.target === 'escalations'
    ? { ...target, asOf, references: [DURABLE_WAIT_REFERENCE] }
    : { ...target, asOf };
}

/** The deployment's minimum retention for a target, in days (start config, default 30). */
export function floorDays(target: RetentionTarget): number {
  return minimumRetentionDays(target);
}

export function targetPolicies(): RetentionTargetPolicy[] {
  return RUN_ORDER.map((target) => {
    const floor = floorDays(target);
    return { target, ...TARGET_COPY[target], floorDays: floor, suggestedDays: Math.max(floor, TARGET_COPY[target].suggestedDays) };
  });
}

export function buildPolicy(apps: Types.RetentionApp[], signingReady: boolean): RetentionPolicy {
  const defaultAppId = apps.some((a) => a.schema === DEFAULT_APP_ID) ? DEFAULT_APP_ID : (apps[0]?.schema ?? DEFAULT_APP_ID);
  return {
    apps,
    defaultAppId,
    targets: targetPolicies(),
    pacing: PACING_BOUNDS,
    guardrails: GUARDRAIL_LIMITS,
    schedules: SCHEDULE_POLICY,
    planTtlSeconds: PLAN_TTL_SECONDS,
    signingReady,
  };
}

/**
 * `now` minus whole calendar months in UTC. A day the target month lacks
 * clamps to that month's last day (May 31 minus 3 months is Feb 28), so the
 * cutoff never lands later than the calendar age asked for.
 */
export function subtractMonths(now: Date, months: number): Date {
  const day = now.getUTCDate();
  const result = new Date(now.getTime());
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() - months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

/** `now` minus an age. Hours, days and weeks are fixed lengths; months are calendar months. */
function subtractAge(now: Date, amount: number, unit: RetentionAgeUnit): Date {
  if (unit === 'hours') return new Date(now.getTime() - amount * 3_600_000);
  if (unit === 'days') return new Date(now.getTime() - amount * DAY_MS);
  if (unit === 'weeks') return new Date(now.getTime() - amount * 7 * DAY_MS);
  return subtractMonths(now, amount);
}

/** The absolute instant a target request names, as ISO 8601. */
export function resolveBefore(request: RetentionTargetRequest, now: Date): string {
  const hasAge = request.olderThan !== undefined && request.olderThan !== null;
  const hasBefore = request.before !== undefined && request.before !== null && request.before !== '';
  if (hasAge === hasBefore) {
    throw new RetentionError(400, `${request.target}: give exactly one of olderThan or before`);
  }
  if (hasAge) {
    const { amount, unit } = request.olderThan!;
    if (!AGE_UNITS.includes(unit)) {
      throw new RetentionError(400, `${request.target}: olderThan.unit is one of ${AGE_UNITS.join(', ')}`);
    }
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      throw new RetentionError(400, `${request.target}: olderThan.amount is a positive number`);
    }
    if (unit === 'months' && !Number.isInteger(amount)) {
      throw new RetentionError(400, `${request.target}: months are whole numbers`);
    }
    return subtractAge(now, amount, unit).toISOString();
  }
  const parsed = new Date(request.before!);
  if (Number.isNaN(parsed.getTime())) {
    throw new RetentionError(400, `${request.target}: before is an ISO 8601 instant`);
  }
  return parsed.toISOString();
}

/** The newest instant a target may delete up to. */
export function floorInstant(target: RetentionTarget, now: Date): Date {
  return new Date(now.getTime() - floorDays(target) * DAY_MS);
}

/** Refuse a scope that reaches inside the target's floor. */
export function assertFloor(target: RetentionTarget, before: string, now: Date): void {
  const limit = floorInstant(target, now);
  if (new Date(before).getTime() > limit.getTime()) {
    throw new RetentionMinimumError(
      `${target}: ${before} is inside this deployment's ${floorDays(target)}-day minimum retention; choose ${limit.toISOString()} or earlier`,
    );
  }
}

export interface ResolvedTarget {
  target: RetentionTarget;
  before: string;
  includeDeadLettered: boolean;
}

/** Validate a plan request and resolve each target to an absolute scope, in run order. */
export function resolvePlanTargets(request: RetentionPlanRequest, now: Date): ResolvedTarget[] {
  if (!request || typeof request.appId !== 'string' || !request.appId) {
    throw new RetentionError(400, 'appId is required');
  }
  if (!Array.isArray(request.targets) || request.targets.length === 0) {
    throw new RetentionError(400, 'targets must list at least one target');
  }
  const seen = new Set<RetentionTarget>();
  for (const entry of request.targets) {
    if (!isRetentionTarget(entry?.target)) {
      throw new RetentionError(400, `target is one of ${RUN_ORDER.join(', ')}`);
    }
    if (seen.has(entry.target)) throw new RetentionError(400, `${entry.target} is listed twice`);
    seen.add(entry.target);
  }
  return RUN_ORDER.filter((t) => seen.has(t)).map((target) => {
    const entry = request.targets.find((t) => t.target === target)!;
    const before = resolveBefore(entry, now);
    assertFloor(target, before, now);
    return { target, before, includeDeadLettered: isStreamTarget(target) && entry.includeDeadLettered === true };
  });
}

function boundedNumber(name: keyof RetentionPolicy['pacing'], value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RetentionError(400, `pacing.${name} is a number from ${min} to ${max}`);
  }
  return value;
}

/** Defaults overlaid with the caller's pacing, each field checked against its bounds. */
export function resolvePacing(input: Partial<RetentionPacing> | undefined): RetentionPacing {
  const pacing = { ...DEFAULT_PACING };
  if (!input) return pacing;
  const b = PACING_BOUNDS;
  if (input.targetBatchMs !== undefined) pacing.targetBatchMs = boundedNumber('targetBatchMs', input.targetBatchMs, b.targetBatchMs.min, b.targetBatchMs.max);
  if (input.maxRowsPerBatch !== undefined) pacing.maxRowsPerBatch = Math.floor(boundedNumber('maxRowsPerBatch', input.maxRowsPerBatch, b.maxRowsPerBatch.min, b.maxRowsPerBatch.max));
  if (input.restRatio !== undefined) pacing.restRatio = boundedNumber('restRatio', input.restRatio, b.restRatio.min, b.restRatio.max);
  if (input.maxMinutes !== undefined && input.maxMinutes !== null) {
    pacing.maxMinutes = boundedNumber('maxMinutes', input.maxMinutes, b.maxMinutes.min, b.maxMinutes.max);
  }
  return pacing;
}

/** A schedule's relative scope resolved against `now`, checked against the floors, in run order. */
export function resolveScope(appId: string, scope: RetentionScopeTarget[], now: Date): ResolvedTarget[] {
  return resolvePlanTargets({ appId, targets: scope.map((s) => ({ ...s })) }, now);
}
