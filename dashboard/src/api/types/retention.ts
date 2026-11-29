// Mirrors types/retention.ts on the server and the survey shapes from
// @hotmeshio/hotmesh (types/retention.ts in the SDK).

export type RetentionTarget = 'jobs' | 'engine_streams' | 'worker_streams' | 'escalations';
export type RetentionAgeUnit = 'hours' | 'days' | 'weeks' | 'months';

export interface RetentionTargetRequest {
  target: RetentionTarget;
  olderThan?: { amount: number; unit: RetentionAgeUnit };
  before?: string;
  includeDeadLettered?: boolean;
}

export interface RetentionPlanRequest {
  appId: string;
  targets: RetentionTargetRequest[];
  rehearse?: boolean;
}

export interface RetentionPacing {
  targetBatchMs: number;
  maxRowsPerBatch: number;
  restRatio: number;
  maxMinutes: number | null;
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
  floorDays: number;
  suggestedDays: number;
}

export interface RetentionApp {
  schema: string;
  tables: RetentionTarget[];
}

export interface RetentionPolicy {
  apps: RetentionApp[];
  defaultAppId: string;
  targets: RetentionTargetPolicy[];
  pacing: {
    targetBatchMs: RetentionBounds;
    maxRowsPerBatch: RetentionBounds;
    restRatio: RetentionBounds;
    maxMinutes: { min: number; max: number; default: number | null };
  };
  guardrails: { maxReplicationLagMb: number; maxBacklogGrowth: number; maxDeadRows: number };
  schedules: { maxRowsPerRun: RetentionBounds; failureLimit: number };
  planTtlSeconds: number;
  signingReady: boolean;
}

export interface RetentionProtectedCounts {
  open?: number;
  inRetention?: number;
  newerThanCutoff?: number;
  pendingEscalation?: number;
  openOrigin?: number;
  newerThanCutoffMessages?: number;
  deadLettered?: number;
  unprocessed?: number;
  pending?: number;
  newerThanCutoffEnded?: number;
  openReference?: number;
}

export interface RetentionTableStats {
  table: string;
  liveRows: number;
  deadRows: number;
  totalBytes: number;
  indexBytes: number;
  lastAutovacuum: string | null;
  lastAutoanalyze: string | null;
}

export interface RetentionTargetSurvey {
  target: RetentionTarget;
  before: string;
  asOf: string;
  includeDeadLettered: boolean;
  eligible: number;
  oldest: string | null;
  newest: string | null;
  protected: RetentionProtectedCounts;
  histogram: Array<{ bucket: string; count: number }>;
  byEntity?: Array<{ entity: string | null; count: number }>;
  /** Escalations: eligible rows by role, carried in `entity`. */
  byRole?: Array<{ entity: string | null; count: number }>;
  attributes?: { rows: number; exact: boolean; perJob: number; sampled: number };
  estimatedBytes: number;
  tables: RetentionTableStats[];
}

export interface RetentionHealth {
  serverVersion: string;
  backlog: { engine: number; worker: number };
  replicationSlots: Array<{ name: string; plugin: string | null; active: boolean; lagBytes: number | null }> | null;
  longTransactions: Array<{ pid: number; seconds: number; state: string | null; query: string | null }> | null;
}

export interface RetentionSurvey {
  appId: string;
  schema: string;
  surveyedAt: string;
  targets: RetentionTargetSurvey[];
  health: RetentionHealth;
}

export interface RetentionPlanTarget {
  target: RetentionTarget;
  before: string;
  includeDeadLettered: boolean;
  eligible: number;
}

export interface RetentionPlan {
  id: string;
  token: string;
  appId: string;
  asOf: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  targets: RetentionPlanTarget[];
  totalEligible: number;
  confirmPhrase: string;
}

export interface RetentionRehearsal {
  target: RetentionTarget;
  deleted: number;
  attributesDeleted: number;
  ms: number;
  rowsPerSecond: number;
}

export type RetentionAdviceLevel = 'light' | 'moderate' | 'heavy';

export interface RetentionAdvice {
  level: RetentionAdviceLevel;
  totalRows: number;
  estimatedSeconds: number | null;
  messages: string[];
  suggestedSteps: Array<{ target: RetentionTarget; before: string; eligible: number }>;
}

export interface RetentionPlanResponse {
  plan: RetentionPlan;
  survey: RetentionSurvey;
  rehearsal: RetentionRehearsal[] | null;
  advice: RetentionAdvice;
}

export type * from './retention-session';
