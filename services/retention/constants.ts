import type { Types } from '@hotmeshio/hotmesh';
import type {
  RetentionActiveStatus,
  RetentionGuardrailKey,
  RetentionScheduleEventVerb,
  RetentionSessionCommand,
  RetentionSessionEventVerb,
  RetentionSessionKind,
  RetentionSessionStatus,
  RetentionTarget,
  RetentionTargetRunStatus,
} from '../../types/retention';

/** Targets in the order a session walks them: cheapest and safest first, the audit record last. */
export const RUN_ORDER: readonly RetentionTarget[] = ['engine_streams', 'worker_streams', 'jobs', 'escalations'];

export const STREAM_TARGETS: readonly RetentionTarget[] = ['engine_streams', 'worker_streams'];

/** Targets whose rows carry attribute rows that go with them. */
export const ATTRIBUTE_TARGETS: readonly RetentionTarget[] = ['jobs'];

/**
 * The Temporal/DBOS relay's waits name escalations; one whose outcome is not
 * yet delivered (`delivered_at` null) keeps its escalation out of every cleanup.
 */
export const DURABLE_WAIT_REFERENCE: Types.RetentionEscalationReference = {
  table: 'public.lt_durable_waits',
  column: 'escalation_id',
  openColumn: 'delivered_at',
};

/** Event types: `system.maintenance.retention.session.{id}.{verb}` and `...schedule.{id}.{verb}`. */
export const RETENTION_EVENT_PREFIX = 'system.maintenance.retention';
export const SESSION_EVENT_SEGMENT = 'session';
export const SCHEDULE_EVENT_SEGMENT = 'schedule';

export const RETENTION_EVENT_SOURCE = 'retention';

/** Session advisory lock held by the one backend running batches. */
export const RETENTION_LOCK = { classId: 19540, objId: 29541 } as const;

/** Transaction advisory lock class for schedule changes; the second key is hashtext(id). */
export const SCHEDULE_LOCK_CLASS = 19542;

export const SESSION_KIND = {
  MANUAL: 'manual',
  SCHEDULED: 'scheduled',
} as const satisfies Record<string, RetentionSessionKind>;

export const SESSION_STATUS = {
  RUNNING: 'running',
  PAUSED: 'paused',
  CANCELLING: 'cancelling',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
  INTERRUPTED: 'interrupted',
  SKIPPED: 'skipped',
} as const satisfies Record<string, RetentionSessionStatus>;

/** Statuses that hold the singleton index. */
export const ACTIVE_STATUSES: readonly RetentionActiveStatus[] = [
  SESSION_STATUS.RUNNING, SESSION_STATUS.PAUSED, SESSION_STATUS.CANCELLING,
];

export const TARGET_STATUS = {
  PENDING: 'pending',
  RUNNING: 'running',
  DONE: 'done',
  CAPPED: 'capped',
  STOPPED: 'stopped',
} as const satisfies Record<string, RetentionTargetRunStatus>;

export const GUARDRAIL = {
  REPLICATION: 'replication',
  BACKLOG: 'backlog',
  BLOCKING: 'blocking',
  VACUUM: 'vacuum',
  ERRORS: 'errors',
} as const satisfies Record<string, RetentionGuardrailKey>;

/** Guardrails whose pause lifts once conditions stay clear. */
export const PRESSURE_GUARDRAILS: readonly RetentionGuardrailKey[] = [
  GUARDRAIL.REPLICATION, GUARDRAIL.BACKLOG, GUARDRAIL.BLOCKING, GUARDRAIL.VACUUM,
];

export const SESSION_EVENT = {
  STARTED: 'started',
  PROGRESS: 'progress',
  PAUSED: 'paused',
  RESUMED: 'resumed',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
  INTERRUPTED: 'interrupted',
  SKIPPED: 'skipped',
} as const satisfies Record<string, RetentionSessionEventVerb>;

export const SCHEDULE_EVENT = {
  CREATED: 'created',
  UPDATED: 'updated',
  DELETED: 'deleted',
  FIRED: 'fired',
  DISABLED: 'disabled',
} as const satisfies Record<string, RetentionScheduleEventVerb>;

export const SESSION_COMMAND = {
  PAUSE: 'pause',
  RESUME: 'resume',
  CANCEL: 'cancel',
} as const satisfies Record<string, RetentionSessionCommand>;

export const PAUSE_REASON_OPERATOR = 'operator';

/** Postgres error codes a batch retries at a smaller size. */
export const RETRYABLE_PG_CODES = ['55P03', '57014'] as const;

export const UNIQUE_VIOLATION = '23505';
export const SINGLETON_INDEX = 'idx_lt_retention_sessions_singleton';
export const PLAN_ID_CONSTRAINT = 'lt_retention_sessions_plan_id_key';

export const RETENTION_LOG = {
  PLAN_CREATED: '[lt-retention] plan.created',
  PLAN_REFUSED: '[lt-retention] plan.refused',
  SESSION_STARTED: '[lt-retention] session.started',
  SESSION_RESUMED: '[lt-retention] session.resumed',
  SESSION_COMMAND: '[lt-retention] session.command',
  SESSION_PAUSED: '[lt-retention] session.paused',
  SESSION_FINISHED: '[lt-retention] session.finished',
  SESSION_FAILED: '[lt-retention] session.failed',
  SESSION_SKIPPED: '[lt-retention] session.skipped',
  SESSIONS_INTERRUPTED: '[lt-retention] sessions.interrupted',
  SAVE_FAILED: '[lt-retention] session.save_failed',
  CONNECTION_LOST: '[lt-retention] session.connection_lost',
  BATCH_RETRY: '[lt-retention] batch.retry',
  PRESSURE_UNREADABLE: '[lt-retention] pressure.unreadable',
  SCHEDULE_CREATED: '[lt-retention] schedule.created',
  SCHEDULE_UPDATED: '[lt-retention] schedule.updated',
  SCHEDULE_DELETED: '[lt-retention] schedule.deleted',
  SCHEDULE_DISABLED: '[lt-retention] schedule.disabled',
  SCHEDULE_FIRED: '[lt-retention] schedule.fired',
  SCHEDULE_FIRE_FAILED: '[lt-retention] schedule.fire_failed',
  SCHEDULE_TICK_SKIPPED: '[lt-retention] schedule.tick_skipped',
  SCHEDULES_ARMED: '[lt-retention] schedules.armed',
  CRON_INTERRUPT_FAILED: '[lt-retention] schedule.interrupt_failed',
} as const;

/** An active session whose heartbeat is older than this, with its lock free, was interrupted. */
export const STALE_SESSION_MS = 60_000;

/** How often a resting or paused session saves its heartbeat. */
export const HEARTBEAT_MS = 10_000;

/** Least time between progress events to the dashboard. */
export const PROGRESS_EVENT_MS = 1_000;

/** How often a session reads database pressure. */
export const PRESSURE_INTERVAL_MS = 5_000;

/** How long every guardrail must stay clear before a guardrail pause lifts. */
export const GUARDRAIL_CLEAR_MS = 30_000;

/** Tick while paused or resting: how often a requested command is read. */
export const COMMAND_TICK_MS = 1_000;

/** Consecutive retryable batch failures that pause the session. */
export const MAX_CONSECUTIVE_FAILURES = 3;

export const BATCH_LOCK_TIMEOUT_MS = 2_000;
export const BATCH_STATEMENT_TIMEOUT_MS = 30_000;

/** First batch size before the session adapts. */
export const INITIAL_BATCH = { jobs: 25, streams: 1_000 } as const;

/** Largest batch regardless of the row budget. */
export const MAX_BATCH = { jobs: 2_000, streams: 20_000 } as const;

/** Attribute rows assumed per job until a batch or survey measures them. */
export const ASSUMED_ATTRIBUTES_PER_JOB = 250;

/** Rows a rehearsal deletes and rolls back. */
export const REHEARSAL_LIMIT = { jobs: 20, streams: 500 } as const;

/** How long discovered app schemas are reused. */
export const APPS_CACHE_MS = 60_000;

/** Sessions per history page. */
export const SESSION_PAGE = { default: 25, max: 100 } as const;

/** HotMesh cron topic every retention schedule runs under. */
export const SCHEDULE_CRON_TOPIC = 'lt.retention.schedule';
export const SCHEDULE_CRON_ID_PREFIX = 'lt-retention';

/** A schedule fires at most this often. */
export const MIN_SCHEDULE_INTERVAL_MS = 3_600_000;

/** Fire times a preview lists. */
export const PREVIEW_RUNS = 3;

export const SCHEDULE_CADENCE = {
  HOURLY: 'HOURLY',
  DAILY: 'DAILY',
  WEEKLY: 'WEEKLY',
  MONTHLY: 'MONTHLY',
  CUSTOM: 'CUSTOM',
} as const;

export type ScheduleCadenceKind = (typeof SCHEDULE_CADENCE)[keyof typeof SCHEDULE_CADENCE];

/** Why a scheduled fire was skipped. */
export const SKIP_REASON = {
  SESSION_ACTIVE: 'another session was active',
  NOTHING_IN_SCOPE: 'nothing in scope',
} as const;
