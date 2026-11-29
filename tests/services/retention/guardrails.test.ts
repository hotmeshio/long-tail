import { describe, it, expect } from 'vitest';

import { backlogLimit, evaluateGuardrails, trippedPressureGuardrail } from '../../../services/retention/guardrails';
import { GUARDRAIL_LIMITS } from '../../../services/retention/policy';
import { pressure } from '../../helpers/retention-fixtures';

const base = { baselineBacklog: 100, target: 'jobs' as const, consecutiveFailures: 0, limits: GUARDRAIL_LIMITS };
const tripped = (states: ReturnType<typeof evaluateGuardrails>) => states.filter((s) => s.tripped).map((s) => s.key);

describe('evaluateGuardrails', () => {
  it('is all clear under quiet pressure', () => {
    expect(tripped(evaluateGuardrails({ ...base, pressure: pressure() }))).toEqual([]);
  });

  it('trips on replication lag above the limit', () => {
    const states = evaluateGuardrails({ ...base, pressure: pressure({ maxReplicationLagBytes: 2_000 * 1024 * 1024 }) });
    expect(tripped(states)).toEqual(['replication']);
    expect(states.find((s) => s.key === 'replication')).toMatchObject({ value: 2_000, limit: 1_024 });
  });

  it('trips when the backlog grows past baseline x growth + allowance', () => {
    expect(backlogLimit(100, GUARDRAIL_LIMITS)).toBe(1_200);
    expect(tripped(evaluateGuardrails({ ...base, pressure: pressure({ backlog: { engine: 600, worker: 600 } }) }))).toEqual([]);
    expect(tripped(evaluateGuardrails({ ...base, pressure: pressure({ backlog: { engine: 700, worker: 600 } }) }))).toEqual(['backlog']);
  });

  it('trips on blocked sessions, dead rows for the current target, and repeated timeouts', () => {
    expect(tripped(evaluateGuardrails({ ...base, pressure: pressure({ blockedSessions: 1 }) }))).toEqual(['blocking']);
    const dead = pressure({ deadRows: { jobs: 6_000_000, engine_streams: 0, worker_streams: 0, escalations: 0 } });
    expect(tripped(evaluateGuardrails({ ...base, pressure: dead }))).toEqual(['vacuum']);
    expect(tripped(evaluateGuardrails({ ...base, target: 'worker_streams', pressure: dead }))).toEqual([]);
    expect(tripped(evaluateGuardrails({ ...base, consecutiveFailures: 3, pressure: pressure() }))).toEqual(['errors']);
  });

  it('leaves guardrails clear without a reading', () => {
    const states = evaluateGuardrails({ ...base, pressure: null });
    expect(tripped(states)).toEqual([]);
    expect(states.find((s) => s.key === 'replication')?.value).toBeNull();
  });
});

describe('trippedPressureGuardrail', () => {
  it('skips the errors guardrail, which needs an operator to resume', () => {
    const states = evaluateGuardrails({ ...base, consecutiveFailures: 3, pressure: pressure({ blockedSessions: 2 }) });
    expect(trippedPressureGuardrail(states)?.key).toBe('blocking');
    expect(trippedPressureGuardrail(evaluateGuardrails({ ...base, consecutiveFailures: 3, pressure: pressure() }))).toBeNull();
  });
});
