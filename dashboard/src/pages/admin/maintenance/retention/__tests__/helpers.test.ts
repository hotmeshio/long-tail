import { describe, it, expect } from 'vitest';
import {
  ageToBefore,
  buildPlanRequest,
  confirmMatches,
  defaultScope,
  describeScope,
  isStreamTarget,
  floorMessage,
  minimumSentence,
  presetInsideMinimum,
  formatBytes,
  formatBytesCompact,
  formatCountdown,
  formatEstimate,
  humanizeInstants,
  percentOf,
  scopeBefore,
  clampToBounds,
  type TargetScope,
} from '../helpers';
import type { RetentionTargetPolicy } from '../../../../../api/retention';

const NOW = new Date('2026-11-28T12:00:00Z');

const JOBS_POLICY: RetentionTargetPolicy = {
  target: 'jobs',
  label: 'Jobs and attributes',
  description: 'Completed jobs',
  floorDays: 30,
  suggestedDays: 90,
};

describe('escalations target', () => {
  const ESCALATIONS_POLICY: RetentionTargetPolicy = {
    target: 'escalations', label: 'Ended escalations', description: 'Ended escalations', floorDays: 90, suggestedDays: 180,
  };

  it('starts unchecked while the other tables start checked', () => {
    expect(defaultScope(ESCALATIONS_POLICY).included).toBe(false);
    expect(defaultScope(JOBS_POLICY).included).toBe(true);
  });

  it('is not a message table, so plans carry no dead-letter choice for it', () => {
    expect(isStreamTarget('escalations')).toBe(false);
    expect(isStreamTarget('worker_streams')).toBe(true);
    const scope = { ...defaultScope(ESCALATIONS_POLICY), included: true, includeDeadLettered: true };
    expect(buildPlanRequest('durable', [scope], false).targets).toEqual([
      { target: 'escalations', olderThan: { amount: 180, unit: 'days' } },
    ]);
  });

  it('describes its cutoff and minimum in its own words', () => {
    expect(describeScope('escalations', NOW)).toMatch(/^Deletes escalations that ended before /);
    expect(minimumSentence(ESCALATIONS_POLICY)).toBe('This deployment keeps every escalation that ended in the last 90 days.');
  });
});

describe('ageToBefore calendar months', () => {
  const local = (y: number, m: number, d: number) => new Date(y, m, d, 12, 0, 0);

  it('clamps to the last day of a shorter month and handles leap years', () => {
    expect(ageToBefore('3', 'months', local(2026, 4, 31))).toEqual(local(2026, 1, 28));
    expect(ageToBefore('1', 'months', local(2028, 2, 31))).toEqual(local(2028, 1, 29));
    expect(ageToBefore('12', 'months', local(2028, 1, 29))).toEqual(local(2027, 1, 28));
  });

  it('crosses year boundaries', () => {
    expect(ageToBefore('2', 'months', local(2027, 0, 31))).toEqual(local(2026, 10, 30));
  });

  it('refuses an amount that is not a positive number', () => {
    expect(ageToBefore('0', 'months', local(2026, 4, 31))).toBeNull();
    expect(ageToBefore('-1', 'days', local(2026, 4, 31))).toBeNull();
    expect(ageToBefore('', 'days', local(2026, 4, 31))).toBeNull();
  });
});

describe('ageToBefore', () => {
  it('subtracts each unit from now', () => {
    expect(ageToBefore('12', 'hours', NOW)?.toISOString()).toBe('2026-11-28T00:00:00.000Z');
    expect(ageToBefore('2', 'days', NOW)?.toISOString()).toBe('2026-11-26T12:00:00.000Z');
    expect(ageToBefore('1', 'weeks', NOW)?.toISOString()).toBe('2026-11-21T12:00:00.000Z');
    expect(ageToBefore('3', 'months', NOW)?.getUTCMonth()).toBe(7);
  });

  it('returns null for empty, zero, or negative amounts', () => {
    expect(ageToBefore('', 'days', NOW)).toBeNull();
    expect(ageToBefore('0', 'days', NOW)).toBeNull();
    expect(ageToBefore('-5', 'days', NOW)).toBeNull();
    expect(ageToBefore('abc', 'days', NOW)).toBeNull();
  });
});

describe('scopeBefore', () => {
  it('reads an exact date in date mode', () => {
    const scope: TargetScope = { ...defaultScope(JOBS_POLICY), mode: 'date', date: '2026-06-01T08:00' };
    expect(scopeBefore(scope, NOW)?.getFullYear()).toBe(2026);
  });

  it('returns null for an empty date', () => {
    const scope: TargetScope = { ...defaultScope(JOBS_POLICY), mode: 'date', date: '' };
    expect(scopeBefore(scope, NOW)).toBeNull();
  });
});

describe('formatBytesCompact', () => {
  it('keeps figures to at most four digits for the tightest tiles', () => {
    expect(formatBytesCompact(129 * 1024 ** 2)).toBe('129MB');
    expect(formatBytesCompact(56.7 * 1024 ** 2)).toBe('57MB');
    expect(formatBytesCompact(2.8 * 1024 ** 2)).toBe('2.8MB');
    expect(formatBytesCompact(0)).toBe('0B');
  });
});

describe('minimum retention', () => {
  it('states the minimum plainly, and any age at 0 days', () => {
    expect(minimumSentence(JOBS_POLICY)).toBe('This deployment keeps everything completed in the last 30 days.');
    expect(minimumSentence({ ...JOBS_POLICY, floorDays: 0 })).toBe('This deployment allows any age.');
  });

  it('marks presets inside the minimum, whatever their unit', () => {
    const ninety = { ...JOBS_POLICY, floorDays: 90 };
    expect(presetInsideMinimum(60, 'days', ninety, NOW)).toBe(true);
    expect(presetInsideMinimum(2, 'months', ninety, NOW)).toBe(true);
    expect(presetInsideMinimum(12, 'weeks', ninety, NOW)).toBe(true);
    expect(presetInsideMinimum(90, 'days', ninety, NOW)).toBe(false);
    expect(presetInsideMinimum(4, 'months', ninety, NOW)).toBe(false);
  });

  it('allows any positive age at 0 days', () => {
    const none = { ...JOBS_POLICY, floorDays: 0 };
    expect(presetInsideMinimum(1, 'hours', none, NOW)).toBe(false);
    expect(floorMessage(ageToBefore('1', 'hours', NOW), none, NOW)).toBeNull();
  });
});

describe('floorMessage', () => {
  it('allows a cutoff older than the floor', () => {
    expect(floorMessage(ageToBefore('31', 'days', NOW), JOBS_POLICY, NOW)).toBeNull();
  });

  it('names the floor when the cutoff is too recent', () => {
    expect(floorMessage(ageToBefore('29', 'days', NOW), JOBS_POLICY, NOW)).toMatch(/30 days/);
  });

  it('refuses a future cutoff', () => {
    expect(floorMessage(new Date('2027-01-01T00:00:00Z'), JOBS_POLICY, NOW)).toMatch(/past/);
  });
});

describe('confirmMatches', () => {
  const phrase = 'DELETE 48,210 FROM durable';

  it('matches ignoring case and surrounding or repeated spaces', () => {
    expect(confirmMatches('  delete   48,210 from DURABLE ', phrase)).toBe(true);
  });

  it('rejects a different count or app', () => {
    expect(confirmMatches('DELETE 48,211 FROM durable', phrase)).toBe(false);
    expect(confirmMatches('DELETE 48,210 FROM graph', phrase)).toBe(false);
  });

  it('rejects an empty phrase', () => {
    expect(confirmMatches('', '')).toBe(false);
  });
});

describe('buildPlanRequest', () => {
  it('sends relative ages, exact dates, and dead-letter choice for streams only', () => {
    const scopes: TargetScope[] = [
      { ...defaultScope(JOBS_POLICY), amount: '90' },
      { target: 'worker_streams', included: true, mode: 'date', amount: '', unit: 'days', date: '2026-06-01T00:00', includeDeadLettered: true },
      { target: 'engine_streams', included: false, mode: 'age', amount: '7', unit: 'days', date: '', includeDeadLettered: false },
    ];
    const req = buildPlanRequest('durable', scopes, true);
    expect(req.appId).toBe('durable');
    expect(req.rehearse).toBe(true);
    expect(req.targets).toHaveLength(2);
    expect(req.targets[0]).toEqual({ target: 'jobs', olderThan: { amount: 90, unit: 'days' } });
    expect(req.targets[1].target).toBe('worker_streams');
    expect(req.targets[1].before).toMatch(/^2026-06-01T/);
    expect(req.targets[1].includeDeadLettered).toBe(true);
  });
});

describe('formatting', () => {
  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 ** 3)).toBe('5.0 GB');
  });

  it('formats estimates', () => {
    expect(formatEstimate(null)).toMatch(/Measured/);
    expect(formatEstimate(30)).toBe('under a minute');
    expect(formatEstimate(600)).toBe('about 10 minutes');
  });

  it('rewrites ISO instants in server text as readable instants', () => {
    const text = humanizeInstants('jobs: nothing in scope before 2026-10-29T17:42:51.776123Z.');
    expect(text).not.toMatch(/T17:42/);
    expect(text).toMatch(/2026/);
    expect(text.startsWith('jobs: nothing in scope before ')).toBe(true);
    expect(formatEstimate(3 * 3600)).toBe('about 3 hours');
  });

  it('formats a countdown and floors at zero', () => {
    expect(formatCountdown(125_000)).toBe('2:05');
    expect(formatCountdown(-1)).toBe('0:00');
  });

  it('computes a bounded percent', () => {
    expect(percentOf(5, 10)).toBe(50);
    expect(percentOf(20, 10)).toBe(100);
    expect(percentOf(1, 0)).toBe(0);
  });

  it('clamps numeric input into bounds', () => {
    expect(clampToBounds('', 1, 10)).toBeNull();
    expect(clampToBounds('50', 1, 10)).toBe(10);
    expect(clampToBounds('5', 1, 10)).toBe(5);
  });
});
