import type { Types } from '@hotmeshio/hotmesh';

/**
 * Guided retention for the tables that grow as work completes: jobs (with
 * their attributes), engine and worker streams, and ended escalations. Every delete runs
 * from a signed plan produced by a dry run, after a typed confirmation, in
 * small paced batches that stop at the planned row count.
 */

export type RetentionTarget = 'jobs' | 'engine_streams' | 'worker_streams' | 'escalations';

export type RetentionAgeUnit = 'hours' | 'days' | 'weeks' | 'months';

/** One target's scope as requested: a relative age or an exact instant. */
export interface RetentionTargetRequest {
  target: RetentionTarget;
  /** Completed (jobs) or processed (streams) longer ago than this. */
  olderThan?: { amount: number; unit: RetentionAgeUnit };
  /** Completed or processed before this instant (ISO 8601). */
  before?: string;
  /** Streams only. @default false */
  includeDeadLettered?: boolean;
}

export interface RetentionPlanRequest {
  appId: string;
  targets: RetentionTargetRequest[];
  /** Run one rolled-back batch per target to measure the delete rate. @default true */
  rehearse?: boolean;
}

/** How a run paces itself. Every field is bounded by the policy. */
export interface RetentionPacing {
  /** Target wall time per batch transaction. */
  targetBatchMs: number;
  /** Rows (jobs + attributes, or messages) per transaction at most. */
  maxRowsPerBatch: number;
  /** Rest between batches as a multiple of the last batch's time. */
  restRatio: number;
  /** Stop after this many minutes; null runs to completion. */
  maxMinutes: number | null;
}

export interface RetentionGuardrailLimits {
  /** Pause when any replication slot holds more WAL than this. */
  maxReplicationLagMb: number;
  /** Pause when the engine backlog exceeds its starting level by this factor (plus a fixed allowance). */
  maxBacklogGrowth: number;
  /** Pause when dead rows on a target table exceed this, until vacuum catches up. */
  maxDeadRows: number;
}

export interface RetentionBounds {
  min: number;
  max: number;
  default: number;
}

export interface RetentionTargetPolicy {
  target: RetentionTarget;
  label: string;
  description: string;
  /** Youngest allowed age in days. Requests closer to now are refused. */
  floorDays: number;
  /** A suggested starting age in days for the form. */
  suggestedDays: number;
}

/**
 * Deployment-wide retention minimums, set once in the start config. Rows
 * completed (jobs) or processed (streams) more recently than a target's
 * minimum are never deleted by guided retention: not by a review, a
 * session, or a schedule. Each key is optional: jobs and streams default to
 * 30 days, escalations to 90; 0 allows any age.
 *
 * @example
 * start({ retention: { minimumRetentionDays: { jobs: 60, worker_streams: 60, engine_streams: 60, escalations: 90 } } })
 */
export interface LTRetentionConfig {
  minimumRetentionDays?: Partial<Record<RetentionTarget, number>>;
}

export interface RetentionPolicy {
  apps: Types.RetentionApp[];
  defaultAppId: string;
  targets: RetentionTargetPolicy[];
  pacing: {
    targetBatchMs: RetentionBounds;
    maxRowsPerBatch: RetentionBounds;
    restRatio: RetentionBounds;
    maxMinutes: { min: number; max: number; default: number | null };
  };
  guardrails: RetentionGuardrailLimits;
  schedules: {
    maxRowsPerRun: RetentionBounds;
    /** Failed runs in a row before a schedule turns itself off. */
    failureLimit: number;
  };
  planTtlSeconds: number;
  /** False when the server cannot sign plans (JWT_SECRET unset). */
  signingReady: boolean;
}

export interface RetentionPlanTarget {
  target: RetentionTarget;
  before: string;
  includeDeadLettered: boolean;
  /** The run deletes at most this many rows for the target. */
  eligible: number;
}

export interface RetentionPlan {
  id: string;
  /** Opaque signed plan. Send it back to start the run. */
  token: string;
  appId: string;
  asOf: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  targets: RetentionPlanTarget[];
  totalEligible: number;
  /** The phrase the operator types to start the run. */
  confirmPhrase: string;
}

export interface RetentionRehearsal {
  target: RetentionTarget;
  deleted: number;
  attributesDeleted: number;
  ms: number;
  /** Rows (including attributes) per second inside the transaction. */
  rowsPerSecond: number;
}

export type RetentionAdviceLevel = 'light' | 'moderate' | 'heavy';

export interface RetentionAdvice {
  level: RetentionAdviceLevel;
  /** Rows the run touches, attribute rows included. */
  totalRows: number;
  /** Projected wall time at default pacing; null without a rehearsal. */
  estimatedSeconds: number | null;
  messages: string[];
  /** Smaller, oldest-first scopes to run one at a time. */
  suggestedSteps: Array<{ target: RetentionTarget; before: string; eligible: number }>;
}

export interface RetentionPlanResponse {
  plan: RetentionPlan;
  survey: Types.RetentionSurvey;
  rehearsal: RetentionRehearsal[] | null;
  advice: RetentionAdvice;
}

/** One target as a relative age: what a schedule repeats on every run. */
export interface RetentionScopeTarget {
  target: RetentionTarget;
  olderThan: { amount: number; unit: RetentionAgeUnit };
  includeDeadLettered?: boolean;
}

export interface RetentionSessionRequest {
  token: string;
  confirm: string;
  pacing?: Partial<RetentionPacing>;
}

export type RetentionSessionKind = 'manual' | 'scheduled';

export type RetentionSessionStatus =
  | 'running'
  | 'paused'
  | 'cancelling'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'interrupted'
  | 'skipped';

/** Statuses that hold the singleton. At most one session is ever in one of these. */
export type RetentionActiveStatus = Extract<RetentionSessionStatus, 'running' | 'paused' | 'cancelling'>;

export type RetentionTargetRunStatus = 'pending' | 'running' | 'done' | 'capped' | 'stopped';

export interface RetentionTargetProgress {
  target: RetentionTarget;
  before: string;
  planned: number;
  deleted: number;
  attributesDeleted: number;
  batches: number;
  status: RetentionTargetRunStatus;
}

export type RetentionGuardrailKey = 'replication' | 'backlog' | 'blocking' | 'vacuum' | 'errors';

export interface RetentionGuardrailState {
  key: RetentionGuardrailKey;
  label: string;
  tripped: boolean;
  value: number | null;
  limit: number | null;
}

/** What the dry run found for one target, kept with the session for history. */
export interface RetentionSessionTargetSummary {
  target: RetentionTarget;
  before: string;
  eligible: number;
  attributeRows: number;
  oldest: string | null;
  newest: string | null;
  protected: Types.RetentionProtectedCounts;
  estimatedBytes: number;
}

/** One deletion session: a single persisted run of a signed plan. */
export interface RetentionSession {
  id: string;
  kind: RetentionSessionKind;
  scheduleId: string | null;
  planId: string;
  appId: string;
  asOf: string;
  status: RetentionSessionStatus;
  /** Set while paused: 'operator' or the guardrail that paused it. Set on skipped: why. */
  pauseReason: string | null;
  /** A command waiting for the session to apply it after the current batch. */
  requestedCommand: RetentionSessionCommand | null;
  /** The person who started it; for scheduled sessions, the schedule's owner. */
  startedBy: string;
  startedAt: string;
  updatedAt: string;
  heartbeatAt: string | null;
  finishedAt: string | null;
  pacing: RetentionPacing;
  /** The relative ages this session represents; the basis for "schedule this". */
  scope: RetentionScopeTarget[];
  summary: RetentionSessionTargetSummary[];
  targets: RetentionTargetProgress[];
  totals: { planned: number; deleted: number; attributesDeleted: number; batches: number };
  rate: { rowsPerSecond: number; lastBatchMs: number; batchSize: number };
  guardrails: RetentionGuardrailState[];
  error: string | null;
  /** The app instance running (or that last ran) the batches. */
  instance: string | null;
  /** True for an interrupted session that can continue from its saved position. */
  resumable: boolean;
}

export interface RetentionSessionsQuery {
  status?: RetentionSessionStatus;
  kind?: RetentionSessionKind;
  scheduleId?: string;
  /** Page size, at most 100. @default 25 */
  limit?: number;
  /** Rows to skip, newest first. @default 0 */
  offset?: number;
}

export interface RetentionSessionsResponse {
  sessions: RetentionSession[];
  /** Sessions the filters match, across every page. */
  total: number;
  active: RetentionSession | null;
}

export type RetentionSessionCommand = 'pause' | 'resume' | 'cancel';

export type RetentionSessionEventVerb =
  | 'started'
  | 'progress'
  | 'paused'
  | 'resumed'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'interrupted'
  | 'skipped';

/** A recurring cleanup: a scope of relative ages run on a cron cadence. */
export interface RetentionSchedule {
  id: string;
  name: string;
  appId: string;
  scope: RetentionScopeTarget[];
  /** Five-field cron expression, evaluated in UTC. */
  cron: string;
  /** Plain-language cadence, e.g. "Daily at 08:00 UTC". */
  cadence: string;
  /** Rows (jobs + attributes, or messages) a single run deletes at most, oldest first. */
  maxRowsPerRun: number;
  pacing: RetentionPacing;
  enabled: boolean;
  sourceSessionId: string | null;
  lastSessionId: string | null;
  lastStatus: RetentionSessionStatus | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  /** Failed runs in a row. The schedule turns itself off at the limit. */
  consecutiveFailures: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Create a schedule from a past session, or from an explicit scope. */
export interface RetentionScheduleRequest {
  name?: string;
  sessionId?: string;
  appId?: string;
  scope?: RetentionScopeTarget[];
  cron: string;
  maxRowsPerRun?: number;
  pacing?: Partial<RetentionPacing>;
  /** Must equal the confirmPhrase returned by preview. */
  confirm: string;
}

export interface RetentionSchedulePatch {
  name?: string;
  scope?: RetentionScopeTarget[];
  cron?: string;
  maxRowsPerRun?: number;
  pacing?: Partial<RetentionPacing>;
  enabled?: boolean;
  /** Required when scope, cron, or maxRowsPerRun change, or when enabling. */
  confirm?: string;
}

export interface RetentionSchedulePreview {
  appId: string;
  scope: RetentionScopeTarget[];
  cron: string;
  cadence: string;
  /** The next few fire times (ISO 8601 UTC). */
  nextRuns: string[];
  maxRowsPerRun: number;
  confirmPhrase: string;
  /** Floor or validation problems; empty when the schedule can be saved. */
  problems: string[];
}

export interface RetentionSchedulesResponse {
  schedules: RetentionSchedule[];
}

export type RetentionScheduleEventVerb = 'created' | 'updated' | 'deleted' | 'fired' | 'disabled';

export interface RetentionOverviewResponse {
  overview: Types.RetentionOverview;
  active: RetentionSession | null;
  schedules: { total: number; enabled: number; nextRunAt: string | null };
}
