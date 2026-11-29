import type { Types } from '@hotmeshio/hotmesh';
import type { RetentionGuardrailLimits, RetentionGuardrailState, RetentionTarget } from '../../types/retention';

import { GUARDRAIL, MAX_CONSECUTIVE_FAILURES } from './constants';
import { BACKLOG_ALLOWANCE } from './policy';

const MB = 1024 * 1024;

export interface GuardrailInput {
  pressure: Types.RetentionPressure | null;
  baselineBacklog: number;
  target: RetentionTarget | null;
  consecutiveFailures: number;
  limits: RetentionGuardrailLimits;
}

export function backlogOf(pressure: Types.RetentionPressure): number {
  return pressure.backlog.engine + pressure.backlog.worker;
}

export function backlogLimit(baseline: number, limits: RetentionGuardrailLimits): number {
  return Math.round(baseline * limits.maxBacklogGrowth) + BACKLOG_ALLOWANCE;
}

/** Every guardrail's state. A missing reading leaves its guardrail clear. */
export function evaluateGuardrails(input: GuardrailInput): RetentionGuardrailState[] {
  const { pressure, limits } = input;
  const lagMb = pressure?.maxReplicationLagBytes == null ? null : Math.round(pressure.maxReplicationLagBytes / MB);
  const backlog = pressure ? backlogOf(pressure) : null;
  const backlogMax = backlogLimit(input.baselineBacklog, limits);
  const blocked = pressure ? pressure.blockedSessions : null;
  const dead = pressure && input.target ? (pressure.deadRows[input.target] ?? 0) : null;
  return [
    { key: GUARDRAIL.REPLICATION, label: 'Replication lag (MB)', value: lagMb, limit: limits.maxReplicationLagMb, tripped: lagMb !== null && lagMb > limits.maxReplicationLagMb },
    { key: GUARDRAIL.BACKLOG, label: 'Engine backlog', value: backlog, limit: backlogMax, tripped: backlog !== null && backlog > backlogMax },
    { key: GUARDRAIL.BLOCKING, label: 'Sessions waiting on the run', value: blocked, limit: 0, tripped: blocked !== null && blocked > 0 },
    { key: GUARDRAIL.VACUUM, label: 'Dead rows awaiting vacuum', value: dead, limit: limits.maxDeadRows, tripped: dead !== null && dead > limits.maxDeadRows },
    { key: GUARDRAIL.ERRORS, label: 'Consecutive batch timeouts', value: input.consecutiveFailures, limit: MAX_CONSECUTIVE_FAILURES, tripped: input.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES },
  ];
}

/** The first tripped guardrail that lifts on its own when conditions clear. */
export function trippedPressureGuardrail(states: RetentionGuardrailState[]): RetentionGuardrailState | null {
  return states.find((s) => s.tripped && s.key !== GUARDRAIL.ERRORS) ?? null;
}

/** The states with the errors guardrail brought up to the current failure count. */
export function withFailures(states: RetentionGuardrailState[], consecutiveFailures: number): RetentionGuardrailState[] {
  return states.map((s) => (s.key === GUARDRAIL.ERRORS
    ? { ...s, value: consecutiveFailures, tripped: consecutiveFailures >= MAX_CONSECUTIVE_FAILURES }
    : s));
}
