import { describe, it, expect } from 'vitest';

import { cronProblems, describeCadence, nextRuns } from '../../../services/retention/cadence';

describe('schedule cadence', () => {
  it('describes the common shapes in plain language', () => {
    expect(describeCadence('15 * * * *')).toEqual({ kind: 'HOURLY', label: 'Hourly at :15' });
    expect(describeCadence('0 8 * * *')).toEqual({ kind: 'DAILY', label: 'Daily at 08:00 UTC' });
    expect(describeCadence('30 2 * * 0')).toEqual({ kind: 'WEEKLY', label: 'Weekly on Sunday at 02:30 UTC' });
    expect(describeCadence('0 3 1 * *')).toEqual({ kind: 'MONTHLY', label: 'Monthly on day 1 at 03:00 UTC' });
    expect(describeCadence('0 3 * * 1-5')).toEqual({ kind: 'CUSTOM', label: 'Custom: 0 3 * * 1-5' });
  });

  it('accepts five-field crons that fire at most hourly', () => {
    expect(cronProblems('0 * * * *')).toEqual([]);
    expect(cronProblems('0 8 * * 1-5')).toEqual([]);
  });

  it('refuses malformed, unparseable and too-frequent crons', () => {
    expect(cronProblems('0 8 * *')[0]).toMatch(/five-field/);
    expect(cronProblems(42)[0]).toMatch(/five-field/);
    expect(cronProblems('99 8 * * *')[0]).toMatch(/does not parse/);
    expect(cronProblems('*/30 * * * *')[0]).toMatch(/more often than hourly/);
  });

  it('lists the next fire times in UTC', () => {
    expect(nextRuns('0 8 * * *', 2, new Date('2026-11-28T12:00:00Z'))).toEqual([
      '2026-11-29T08:00:00.000Z',
      '2026-11-30T08:00:00.000Z',
    ]);
    expect(nextRuns('nope', 2)).toEqual([]);
  });
});
