import { describe, it, expect } from 'vitest';

import { adviceLevel, buildAdvice, rehearsedRate, suggestSteps } from '../../../services/retention/advice';
import { DEFAULT_PACING } from '../../../services/retention/policy';
import { survey, targetSurvey } from '../../helpers/retention-fixtures';

describe('adviceLevel', () => {
  it('grades by rows touched', () => {
    expect(adviceLevel(249_999)).toBe('light');
    expect(adviceLevel(250_000)).toBe('moderate');
    expect(adviceLevel(5_000_000)).toBe('heavy');
  });
});

describe('rehearsedRate', () => {
  it('blends rows over time across rehearsals', () => {
    expect(rehearsedRate([
      { target: 'jobs', deleted: 20, attributesDeleted: 4_980, ms: 500, rowsPerSecond: 0 },
      { target: 'worker_streams', deleted: 500, attributesDeleted: 0, ms: 500, rowsPerSecond: 0 },
    ])).toBe(5_500);
    expect(rehearsedRate(null)).toBeNull();
  });
});

describe('buildAdvice', () => {
  it('counts attribute rows, estimates time with rest, and states what is kept', () => {
    const s = survey([targetSurvey({
      eligible: 1_000,
      attributes: { rows: 237_000, exact: false, perJob: 237, sampled: 500 },
      protected: { inRetention: 1_110, open: 212 },
    })]);
    const advice = buildAdvice(s, [{ target: 'jobs', deleted: 20, attributesDeleted: 4_740, ms: 100, rowsPerSecond: 47_600 }], DEFAULT_PACING);
    expect(advice.totalRows).toBe(238_000);
    expect(advice.level).toBe('light');
    expect(advice.estimatedSeconds).toBe(Math.ceil((238_000 / 47_600) * 2));
    expect(advice.messages.join('\n')).toMatch(/deletes 1,000 and about 237,000 attribute rows/);
    expect(advice.messages.join('\n')).toMatch(/keeps 1,110 inside engine retention/);
    expect(advice.messages.join('\n')).toMatch(/keeps 212 still running/);
    expect(advice.suggestedSteps).toEqual([]);
  });

  it('notes replication slots and long transactions', () => {
    const s = survey([targetSurvey({ eligible: 0 })], {
      replicationSlots: [{ name: 'dms_slot', plugin: 'pgoutput', active: true, lagBytes: 300 * 1024 * 1024 }],
      longTransactions: [{ pid: 7, seconds: 120, state: 'idle in transaction', query: null }],
    });
    const text = buildAdvice(s, null, DEFAULT_PACING).messages.join('\n');
    expect(text).toMatch(/dms_slot holds 300 MB/);
    expect(text).toMatch(/1 transaction\(s\) open longer than a minute/);
  });

  it('suggests oldest-first steps for a heavy plan', () => {
    const histogram = Array.from({ length: 6 }, (_, i) => ({ bucket: new Date(Date.UTC(2026, 0, 1 + i * 7)).toISOString(), count: 5_000 }));
    const s = survey([targetSurvey({ eligible: 30_000, histogram, attributes: { rows: 30_000 * 237, exact: false, perJob: 237, sampled: 500 } })]);
    const advice = buildAdvice(s, null, DEFAULT_PACING);
    expect(advice.level).toBe('heavy');
    expect(advice.estimatedSeconds).toBeNull();
    expect(advice.suggestedSteps.length).toBeGreaterThan(1);
    expect(advice.suggestedSteps.at(-1)).toMatchObject({ before: s.targets[0].before, eligible: 30_000 });
    const befores = advice.suggestedSteps.map((step) => step.before);
    expect([...befores].sort()).toEqual(befores);
  });
});

describe('suggestSteps', () => {
  it('returns nothing when one bucket holds everything', () => {
    expect(suggestSteps(targetSurvey({ histogram: [{ bucket: '2026-01-01T00:00:00.000Z', count: 100 }] }))).toEqual([]);
  });
});
