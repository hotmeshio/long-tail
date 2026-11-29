import type {
  RetentionOverviewResponse,
  RetentionPlanResponse,
  RetentionPolicy,
  RetentionSchedule,
  RetentionSession,
} from '../../../../../api/retention';

export const POLICY: RetentionPolicy = {
  apps: [
    { schema: 'durable', tables: ['jobs', 'engine_streams', 'worker_streams', 'escalations'] },
    { schema: 'graph', tables: ['jobs', 'engine_streams', 'worker_streams'] },
  ],
  defaultAppId: 'durable',
  targets: [
    { target: 'jobs', label: 'Jobs and attributes', description: 'Completed jobs and their attribute rows.', floorDays: 30, suggestedDays: 90 },
    { target: 'worker_streams', label: 'Worker messages', description: 'Processed worker messages.', floorDays: 30, suggestedDays: 90 },
    { target: 'engine_streams', label: 'Engine messages', description: 'Processed engine messages.', floorDays: 7, suggestedDays: 30 },
    { target: 'escalations', label: 'Ended escalations', description: 'Resolved, cancelled and expired escalations.', floorDays: 90, suggestedDays: 180 },
  ],
  pacing: {
    targetBatchMs: { min: 50, max: 5000, default: 300 },
    maxRowsPerBatch: { min: 1000, max: 100000, default: 25000 },
    restRatio: { min: 0, max: 10, default: 1 },
    maxMinutes: { min: 1, max: 720, default: null },
  },
  guardrails: { maxReplicationLagMb: 1024, maxBacklogGrowth: 2, maxDeadRows: 5_000_000 },
  schedules: { maxRowsPerRun: { min: 1000, max: 5_000_000, default: 250_000 }, failureLimit: 3 },
  planTtlSeconds: 900,
  signingReady: true,
};

export const PLAN_RESPONSE: RetentionPlanResponse = {
  plan: {
    id: 'a1b2c3d4e5f6',
    token: 'signed-token',
    appId: 'durable',
    asOf: '2026-11-28T12:00:00Z',
    createdBy: 'superadmin',
    createdAt: '2026-11-28T12:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z',
    targets: [{ target: 'jobs', before: '2026-08-30T12:00:00Z', includeDeadLettered: false, eligible: 1200 }],
    totalEligible: 1200,
    confirmPhrase: 'DELETE 1,200 FROM durable',
  },
  survey: {
    appId: 'durable',
    schema: 'durable',
    surveyedAt: '2026-11-28T12:00:00Z',
    targets: [{
      target: 'jobs',
      before: '2026-08-30T12:00:00Z',
      asOf: '2026-11-28T12:00:00Z',
      includeDeadLettered: false,
      eligible: 1200,
      oldest: '2026-06-01T00:00:00Z',
      newest: '2026-08-29T23:00:00Z',
      protected: { open: 212, inRetention: 40, pendingEscalation: 3 },
      histogram: [{ bucket: '2026-06-01T00:00:00Z', count: 400 }, { bucket: '2026-06-08T00:00:00Z', count: 800 }],
      byEntity: [{ entity: 'reviewContent', count: 900 }, { entity: null, count: 300 }],
      attributes: { rows: 284_000, exact: false, perJob: 236.6, sampled: 500 },
      estimatedBytes: 80 * 1024 * 1024,
      tables: [{ table: 'durable.jobs', liveRows: 1300, deadRows: 10, totalBytes: 2_700_000, indexBytes: 900_000, lastAutovacuum: null, lastAutoanalyze: null }],
    }],
    health: { serverVersion: '18.3', backlog: { engine: 0, worker: 2 }, replicationSlots: [], longTransactions: [] },
  },
  rehearsal: [{ target: 'jobs', deleted: 25, attributesDeleted: 5900, ms: 120, rowsPerSecond: 49_000 }],
  advice: { level: 'moderate', totalRows: 285_200, estimatedSeconds: 600, messages: ['Runs in about 10 minutes at default pacing.'], suggestedSteps: [] },
};

export const SESSION: RetentionSession = {
  id: 'session-1',
  kind: 'manual',
  scheduleId: null,
  planId: 'a1b2c3d4e5f6',
  appId: 'durable',
  asOf: '2026-11-28T12:00:00Z',
  status: 'running',
  pauseReason: null,
  requestedCommand: null,
  startedBy: 'user-1',
  startedAt: '2026-11-28T12:01:00Z',
  updatedAt: '2026-11-28T12:02:00Z',
  heartbeatAt: '2026-11-28T12:02:00Z',
  finishedAt: null,
  pacing: { targetBatchMs: 300, maxRowsPerBatch: 25000, restRatio: 1, maxMinutes: null },
  scope: [
    { target: 'jobs', olderThan: { amount: 90, unit: 'days' } },
    { target: 'worker_streams', olderThan: { amount: 90, unit: 'days' }, includeDeadLettered: false },
  ],
  summary: [{
    target: 'jobs', before: '2026-08-30T12:00:00Z', eligible: 1200, attributeRows: 284_000,
    oldest: '2026-06-01T00:00:00Z', newest: '2026-08-29T23:00:00Z', protected: { open: 212 }, estimatedBytes: 1000,
  }],
  targets: [{ target: 'jobs', before: '2026-08-30T12:00:00Z', planned: 1200, deleted: 600, attributesDeleted: 142_000, batches: 6, status: 'running' }],
  totals: { planned: 1200, deleted: 600, attributesDeleted: 142_000, batches: 6 },
  rate: { rowsPerSecond: 21_000, lastBatchMs: 280, batchSize: 100 },
  guardrails: [
    { key: 'replication', label: 'Replication lag', tripped: false, value: 0, limit: 1024 },
    { key: 'backlog', label: 'Engine backlog', tripped: false, value: 2, limit: 1002 },
  ],
  error: null,
  instance: 'lt-1:42',
  resumable: false,
};

export const COMPLETED_SESSION: RetentionSession = {
  ...SESSION,
  id: 'session-0',
  status: 'completed',
  finishedAt: '2026-11-28T12:05:00Z',
  totals: { ...SESSION.totals, deleted: 1200 },
  targets: [{ ...SESSION.targets[0], deleted: 1200, status: 'capped' }],
};

export const SCHEDULE: RetentionSchedule = {
  id: 'schedule-1',
  name: 'Nightly jobs cleanup',
  appId: 'durable',
  scope: SESSION.scope,
  cron: '0 8 * * *',
  cadence: 'Daily at 08:00 UTC',
  maxRowsPerRun: 250_000,
  pacing: SESSION.pacing,
  enabled: true,
  sourceSessionId: 'session-0',
  lastSessionId: 'session-0',
  lastStatus: 'completed',
  lastRunAt: '2026-11-28T08:00:00Z',
  nextRunAt: '2026-11-29T08:00:00Z',
  consecutiveFailures: 0,
  createdBy: 'user-1',
  createdAt: '2026-11-20T00:00:00Z',
  updatedAt: '2026-11-20T00:00:00Z',
};

export const OVERVIEW: RetentionOverviewResponse = {
  overview: {
    appId: 'durable',
    schema: 'durable',
    readAt: '2026-11-28T12:00:00Z',
    targets: [
      { target: 'jobs', oldest: '2026-05-01T00:00:00Z', tables: [
        { table: 'durable.jobs', liveRows: 1400, deadRows: 10, totalBytes: 3_000_000, indexBytes: 900_000, lastAutovacuum: null, lastAutoanalyze: null },
        { table: 'durable.jobs_attributes', liveRows: 325_000, deadRows: 50, totalBytes: 90_000_000, indexBytes: 20_000_000, lastAutovacuum: null, lastAutoanalyze: null },
      ] },
      { target: 'worker_streams', oldest: '2026-05-02T00:00:00Z', tables: [
        { table: 'durable.worker_streams', liveRows: 14_000, deadRows: 0, totalBytes: 33_000_000, indexBytes: 5_000_000, lastAutovacuum: null, lastAutoanalyze: null },
      ] },
      { target: 'engine_streams', oldest: null, tables: [
        { table: 'durable.engine_streams', liveRows: 0, deadRows: 0, totalBytes: 8192, indexBytes: 8192, lastAutovacuum: null, lastAutoanalyze: null },
      ] },
      { target: 'escalations', oldest: '2026-03-01T00:00:00Z', tables: [
        { table: 'public.hmsh_escalations', liveRows: 2_400, deadRows: 12, totalBytes: 6_000_000, indexBytes: 2_000_000, lastAutovacuum: null, lastAutoanalyze: null },
      ] },
    ],
    backlog: { engine: 0, worker: 3 },
  },
  active: null,
  schedules: { total: 1, enabled: 1, nextRunAt: '2026-11-29T08:00:00Z' },
};
