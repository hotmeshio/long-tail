import type { Types } from '@hotmeshio/hotmesh';

import type { PlanPayload } from '../../services/retention/plan-token';

export const NOW = new Date('2026-11-28T12:00:00.000Z');
export const DAY_MS = 86_400_000;

export const daysAgo = (days: number, from: Date = NOW) => new Date(from.getTime() - days * DAY_MS).toISOString();

export function targetSurvey(overrides: Partial<Types.RetentionTargetSurvey> = {}): Types.RetentionTargetSurvey {
  return {
    target: 'jobs',
    before: daysAgo(90),
    asOf: NOW.toISOString(),
    includeDeadLettered: false,
    eligible: 100,
    oldest: daysAgo(150),
    newest: daysAgo(91),
    protected: {},
    histogram: [],
    estimatedBytes: 1_000_000,
    tables: [],
    ...overrides,
  };
}

export function survey(targets: Types.RetentionTargetSurvey[], health: Partial<Types.RetentionHealth> = {}): Types.RetentionSurvey {
  return {
    appId: 'durable',
    schema: 'durable',
    surveyedAt: NOW.toISOString(),
    targets,
    health: { serverVersion: '18.3', backlog: { engine: 0, worker: 0 }, replicationSlots: [], longTransactions: [], ...health },
  };
}

export function pressure(overrides: Partial<Types.RetentionPressure> = {}): Types.RetentionPressure {
  return {
    backlog: { engine: 0, worker: 0 },
    maxReplicationLagBytes: 0,
    blockedSessions: 0,
    deadRows: { jobs: 0, engine_streams: 0, worker_streams: 0, escalations: 0 },
    readAt: NOW.toISOString(),
    ...overrides,
  };
}

export function planPayload(overrides: Partial<PlanPayload> = {}): PlanPayload {
  return {
    v: 1,
    id: 'abc123def456',
    appId: 'durable',
    asOf: NOW.toISOString(),
    targets: [{ target: 'jobs', before: daysAgo(90), includeDeadLettered: false, eligible: 100 }],
    totalEligible: 100,
    scope: [{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }],
    summary: [],
    createdBy: '00000000-0000-4000-8000-0000000000e1',
    createdAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + 900_000).toISOString(),
    ...overrides,
  };
}
