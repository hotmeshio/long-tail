import { DBA, type Types } from '@hotmeshio/hotmesh';

import { connectDedicatedClient } from '../../lib/db';
import { loggerRegistry } from '../../lib/logger';
import type {
  RetentionPlan,
  RetentionPlanRequest,
  RetentionPlanResponse,
  RetentionRehearsal,
  RetentionScopeTarget,
  RetentionSessionTargetSummary,
  RetentionTarget,
} from '../../types/retention';

import { buildAdvice } from './advice';
import { assertKnownApp } from './apps';
import { REHEARSAL_LIMIT, RETENTION_LOG } from './constants';
import { assertSigningReady, confirmPhrase, planIdFor, signPlan, type PlanPayload } from './plan-token';
import { DAY_MS, DEFAULT_PACING, PLAN_TTL_SECONDS, carriesAttributes, criteriaFor, isStreamTarget, resolvePlanTargets, type ResolvedTarget } from './policy';
import type { RetentionActor, RetentionClient } from './types';

export async function databaseNow(client: RetentionClient): Promise<Date> {
  const { rows } = await client.query('SELECT now() AS now');
  return new Date(rows[0].now);
}

/** One rolled-back batch per target with rows in scope, to measure the delete rate. */
async function rehearseTargets(
  appId: string,
  client: RetentionClient,
  scopes: Types.RetentionCriteria[],
  survey: Types.RetentionSurvey,
): Promise<RetentionRehearsal[]> {
  const rehearsals: RetentionRehearsal[] = [];
  for (const scope of scopes) {
    if (!survey.targets.find((t) => t.target === scope.target)?.eligible) continue;
    const result = await DBA.deleteRetentionBatch({
      appId,
      client: client as any,
      criteria: { ...scope, asOf: scope.asOf! },
      limit: carriesAttributes(scope.target) ? REHEARSAL_LIMIT.jobs : REHEARSAL_LIMIT.streams,
      rehearse: true,
    });
    const rows = result.deleted + result.attributesDeleted;
    rehearsals.push({
      target: scope.target,
      deleted: result.deleted,
      attributesDeleted: result.attributesDeleted,
      ms: result.ms,
      rowsPerSecond: result.ms > 0 ? Math.round(rows / (result.ms / 1000)) : 0,
    });
  }
  return rehearsals;
}

/**
 * The relative ages a plan request represents. An exact instant becomes
 * whole days before `asOf`, rounded toward the older side.
 */
export function scopeOf(request: RetentionPlanRequest, resolved: ResolvedTarget[], asOf: Date): RetentionScopeTarget[] {
  return resolved.map((r) => {
    const entry = request.targets.find((t) => t.target === r.target)!;
    const olderThan = entry.olderThan ?? {
      amount: Math.max(1, Math.ceil((asOf.getTime() - new Date(r.before).getTime()) / DAY_MS)),
      unit: 'days' as const,
    };
    return isStreamTarget(r.target)
      ? { target: r.target, olderThan, includeDeadLettered: r.includeDeadLettered }
      : { target: r.target, olderThan };
  });
}

/** What the survey found per target, in the shape a session keeps. */
export function summarize(survey: Types.RetentionSurvey): RetentionSessionTargetSummary[] {
  return survey.targets.map((t) => ({
    target: t.target,
    before: t.before,
    eligible: t.eligible,
    attributeRows: t.attributes?.rows ?? 0,
    oldest: t.oldest,
    newest: t.newest,
    protected: t.protected,
    estimatedBytes: t.estimatedBytes,
  }));
}

export interface PayloadInput {
  appId: string;
  asOf: string;
  resolved: ResolvedTarget[];
  survey: Types.RetentionSurvey;
  scope: RetentionScopeTarget[];
  actor: RetentionActor;
  now: Date;
  /** Planned rows per target when less than eligible (scheduled caps). */
  caps?: Partial<Record<RetentionTarget, number>>;
}

export function buildPayload(input: PayloadInput): PlanPayload {
  const targets = input.resolved.map((s) => {
    const eligible = input.survey.targets.find((t) => t.target === s.target)?.eligible ?? 0;
    const cap = input.caps?.[s.target];
    return {
      target: s.target,
      before: s.before,
      includeDeadLettered: s.includeDeadLettered,
      eligible: cap === undefined ? eligible : Math.min(eligible, cap),
    };
  });
  const content = {
    appId: input.appId,
    asOf: input.asOf,
    targets,
    totalEligible: targets.reduce((n, t) => n + t.eligible, 0),
    scope: input.scope,
    summary: summarize(input.survey),
    createdBy: input.actor.userId,
    createdAt: input.now.toISOString(),
    expiresAt: new Date(input.now.getTime() + PLAN_TTL_SECONDS * 1000).toISOString(),
  };
  return { v: 1, id: planIdFor(content), ...content };
}

function toPlan(payload: PlanPayload): RetentionPlan {
  const { v: _v, scope: _scope, summary: _summary, ...plan } = payload;
  return { ...plan, token: signPlan(payload), confirmPhrase: confirmPhrase(payload.totalEligible, payload.appId) };
}

/**
 * Dry run: freeze the scope at the database clock, survey it, optionally
 * rehearse one rolled-back batch per target, and return a signed plan.
 */
export async function createPlan(request: RetentionPlanRequest, actor: RetentionActor): Promise<RetentionPlanResponse> {
  assertSigningReady();
  const client = await connectDedicatedClient();
  try {
    // 1. Freeze the clock and validate the request against the floors
    const now = await databaseNow(client);
    const resolved = resolvePlanTargets(request, now);
    await assertKnownApp(request.appId, client);
    const asOf = now.toISOString();
    const criteria: Types.RetentionCriteria[] = resolved.map((s) => criteriaFor(s, asOf));

    // 2. Survey, then rehearse
    const survey = await DBA.surveyRetention({ appId: request.appId, client: client as any, criteria });
    const rehearsal = request.rehearse === false ? null : await rehearseTargets(request.appId, client, criteria, survey);

    // 3. Advise and sign
    const advice = buildAdvice(survey, rehearsal, DEFAULT_PACING);
    const scope = scopeOf(request, resolved, now);
    const plan = toPlan(buildPayload({ appId: request.appId, asOf, resolved, survey, scope, actor, now }));
    loggerRegistry.info(RETENTION_LOG.PLAN_CREATED, {
      planId: plan.id, appId: plan.appId, by: actor.userId, totalEligible: plan.totalEligible,
      targets: plan.targets.map((t) => `${t.target}<${t.before}:${t.eligible}`),
    });
    return { plan, survey, rehearsal, advice };
  } finally {
    await client.end();
  }
}
