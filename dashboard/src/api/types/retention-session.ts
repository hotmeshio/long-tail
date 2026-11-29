// Sessions, schedules, and the overview: mirrors types/retention.ts on the server
// and RetentionOverview from @hotmeshio/hotmesh.
import type {
  RetentionAgeUnit,
  RetentionPacing,
  RetentionProtectedCounts,
  RetentionTableStats,
  RetentionTarget,
} from './retention';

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
  | 'running' | 'paused' | 'cancelling' | 'completed' | 'cancelled' | 'failed' | 'interrupted' | 'skipped';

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

export interface RetentionGuardrailState {
  key: 'replication' | 'backlog' | 'blocking' | 'vacuum' | 'errors';
  label: string;
  tripped: boolean;
  value: number | null;
  limit: number | null;
}

export interface RetentionSessionTargetSummary {
  target: RetentionTarget;
  before: string;
  eligible: number;
  attributeRows: number;
  oldest: string | null;
  newest: string | null;
  protected: RetentionProtectedCounts;
  estimatedBytes: number;
}

export interface RetentionSession {
  id: string;
  kind: RetentionSessionKind;
  scheduleId: string | null;
  planId: string;
  appId: string;
  asOf: string;
  status: RetentionSessionStatus;
  pauseReason: string | null;
  /** A pause or cancel waiting for the current batch to finish. */
  requestedCommand: RetentionSessionCommand | null;
  startedBy: string;
  startedAt: string;
  updatedAt: string;
  heartbeatAt: string | null;
  finishedAt: string | null;
  pacing: RetentionPacing;
  scope: RetentionScopeTarget[];
  summary: RetentionSessionTargetSummary[];
  targets: RetentionTargetProgress[];
  totals: { planned: number; deleted: number; attributesDeleted: number; batches: number };
  rate: { rowsPerSecond: number; lastBatchMs: number; batchSize: number };
  guardrails: RetentionGuardrailState[];
  error: string | null;
  instance: string | null;
  resumable: boolean;
}

export interface RetentionSessionsQuery {
  status?: RetentionSessionStatus;
  kind?: RetentionSessionKind;
  scheduleId?: string;
  limit?: number;
  offset?: number;
}

export interface RetentionSessionsResponse {
  sessions: RetentionSession[];
  total: number;
  active: RetentionSession | null;
}

export type RetentionSessionCommand = 'pause' | 'resume' | 'cancel';

export interface RetentionSchedule {
  id: string;
  name: string;
  appId: string;
  scope: RetentionScopeTarget[];
  cron: string;
  cadence: string;
  maxRowsPerRun: number;
  pacing: RetentionPacing;
  enabled: boolean;
  sourceSessionId: string | null;
  lastSessionId: string | null;
  lastStatus: RetentionSessionStatus | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  consecutiveFailures: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RetentionScheduleRequest {
  name?: string;
  sessionId?: string;
  appId?: string;
  scope?: RetentionScopeTarget[];
  cron: string;
  maxRowsPerRun?: number;
  pacing?: Partial<RetentionPacing>;
  confirm: string;
}

export interface RetentionSchedulePatch {
  name?: string;
  scope?: RetentionScopeTarget[];
  cron?: string;
  maxRowsPerRun?: number;
  pacing?: Partial<RetentionPacing>;
  enabled?: boolean;
  confirm?: string;
}

export interface RetentionSchedulePreview {
  appId: string;
  scope: RetentionScopeTarget[];
  cron: string;
  cadence: string;
  nextRuns: string[];
  maxRowsPerRun: number;
  confirmPhrase: string;
  problems: string[];
}

export interface RetentionSchedulesResponse {
  schedules: RetentionSchedule[];
}

export interface RetentionTargetOverview {
  target: RetentionTarget;
  oldest: string | null;
  tables: RetentionTableStats[];
}

export interface RetentionOverview {
  appId: string;
  schema: string;
  readAt: string;
  targets: RetentionTargetOverview[];
  backlog: { engine: number; worker: number };
}

export interface RetentionOverviewResponse {
  overview: RetentionOverview;
  active: RetentionSession | null;
  schedules: { total: number; enabled: number; nextRunAt: string | null };
}
