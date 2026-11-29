import type { Types } from '@hotmeshio/hotmesh';
import type { RetentionAdvice, RetentionAdviceLevel, RetentionPacing, RetentionRehearsal } from '../../types/retention';

import { GUARDRAIL_LIMITS } from './policy';

const LIGHT_ROWS = 250_000;
const MODERATE_ROWS = 5_000_000;
/** Rows per suggested step when a plan is heavy. */
export const STEP_ROWS = 1_000_000;
const MAX_STEPS = 12;
const MB = 1024 * 1024;

const PROTECTED_COPY: Record<keyof Types.RetentionProtectedCounts, string> = {
  open: 'still running',
  inRetention: 'inside engine retention',
  newerThanCutoff: 'completed after the cutoff',
  pendingEscalation: 'with a pending escalation',
  openOrigin: 'whose root workflow is still running',
  newerThanCutoffMessages: 'processed after the cutoff',
  deadLettered: 'dead-lettered',
  unprocessed: 'not yet processed',
  pending: 'still pending',
  newerThanCutoffEnded: 'ended after the cutoff',
  openReference: 'with an outcome still awaiting delivery',
};

const TARGET_NOUN: Record<Types.RetentionTarget, string> = {
  jobs: 'jobs',
  engine_streams: 'engine messages',
  worker_streams: 'worker messages',
  escalations: 'escalations',
};

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

/** Rows a target's walk touches: jobs count their attribute rows. */
export function rowsFor(target: Types.RetentionTargetSurvey): number {
  return target.eligible + (target.attributes?.rows ?? 0);
}

function rowsPerEligible(target: Types.RetentionTargetSurvey): number {
  return target.eligible > 0 ? rowsFor(target) / target.eligible : 1;
}

export function adviceLevel(totalRows: number): RetentionAdviceLevel {
  if (totalRows < LIGHT_ROWS) return 'light';
  if (totalRows < MODERATE_ROWS) return 'moderate';
  return 'heavy';
}

/** Rows per second measured across the rehearsals, or null without one. */
export function rehearsedRate(rehearsal: RetentionRehearsal[] | null): number | null {
  if (!rehearsal?.length) return null;
  const rows = rehearsal.reduce((n, r) => n + r.deleted + r.attributesDeleted, 0);
  const ms = rehearsal.reduce((n, r) => n + r.ms, 0);
  return rows > 0 && ms > 0 ? rows / (ms / 1000) : null;
}

/** Oldest-first scopes of about STEP_ROWS each, cut at histogram bucket boundaries. */
export function suggestSteps(target: Types.RetentionTargetSurvey): RetentionAdvice['suggestedSteps'] {
  const perRow = rowsPerEligible(target);
  const buckets = [...target.histogram].sort((a, b) => a.bucket.localeCompare(b.bucket));
  const steps: RetentionAdvice['suggestedSteps'] = [];
  let cumulative = 0;
  let sinceLast = 0;
  for (let i = 0; i < buckets.length - 1 && steps.length < MAX_STEPS - 1; i++) {
    cumulative += buckets[i].count;
    sinceLast += buckets[i].count * perRow;
    if (sinceLast >= STEP_ROWS) {
      steps.push({ target: target.target, before: new Date(buckets[i + 1].bucket).toISOString(), eligible: cumulative });
      sinceLast = 0;
    }
  }
  if (steps.length) steps.push({ target: target.target, before: target.before, eligible: target.eligible });
  return steps;
}

function targetMessages(target: Types.RetentionTargetSurvey): string[] {
  const noun = TARGET_NOUN[target.target];
  const messages: string[] = [];
  if (target.eligible === 0) {
    messages.push(`${noun}: nothing in scope before ${target.before}.`);
  } else {
    const attributes = target.attributes
      ? ` and ${target.attributes.exact ? '' : 'about '}${fmt(target.attributes.rows)} attribute rows`
      : '';
    messages.push(`${noun}: deletes ${fmt(target.eligible)}${attributes}, from ${target.oldest} to ${target.newest}.`);
  }
  for (const [reason, count] of Object.entries(target.protected) as Array<[keyof Types.RetentionProtectedCounts, number | undefined]>) {
    if (count) messages.push(`${noun}: keeps ${fmt(count)} ${PROTECTED_COPY[reason]}.`);
  }
  return messages;
}

function healthMessages(survey: Types.RetentionSurvey): string[] {
  const messages: string[] = [];
  for (const slot of survey.health.replicationSlots ?? []) {
    if (slot.lagBytes != null) {
      messages.push(`Replication slot ${slot.name} holds ${fmt(slot.lagBytes / MB)} MB; the run pauses above ${fmt(GUARDRAIL_LIMITS.maxReplicationLagMb)} MB.`);
    }
  }
  const long = survey.health.longTransactions ?? [];
  if (long.length) {
    messages.push(`${long.length} transaction(s) open longer than a minute; vacuum reclaims deleted rows after they finish.`);
  }
  return messages;
}

export function buildAdvice(survey: Types.RetentionSurvey, rehearsal: RetentionRehearsal[] | null, pacing: RetentionPacing): RetentionAdvice {
  const totalRows = survey.targets.reduce((n, t) => n + rowsFor(t), 0);
  const level = adviceLevel(totalRows);
  const rate = rehearsedRate(rehearsal);
  const estimatedSeconds = rate ? Math.ceil((totalRows / rate) * (1 + pacing.restRatio)) : null;
  const messages = [
    ...survey.targets.flatMap(targetMessages),
    ...healthMessages(survey),
  ];
  if (level === 'heavy') {
    messages.push(`This plan touches ${fmt(totalRows)} rows. Running the suggested steps oldest first spreads the load and vacuum work.`);
  }
  const suggestedSteps = level === 'heavy'
    ? survey.targets.filter((t) => rowsFor(t) > STEP_ROWS).flatMap(suggestSteps)
    : [];
  return { level, totalRows, estimatedSeconds, messages, suggestedSteps };
}
