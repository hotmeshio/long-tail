import { describe, it, expect, afterEach } from 'vitest';

import {
  DEFAULT_MINIMUM_RETENTION_DAYS, DEFAULT_MINIMUMS_BY_TARGET, configureRetentionMinimums, minimumRetentionDays, resetRetentionMinimums,
} from '../../../services/retention/minimums';

afterEach(() => resetRetentionMinimums());

describe('retention minimums', () => {
  it('keeps 30 days for jobs and messages and 90 for escalations when the start config omits them', () => {
    expect(configureRetentionMinimums(undefined)).toEqual({ engine_streams: 30, worker_streams: 30, jobs: 30, escalations: 90 });
    expect(DEFAULT_MINIMUM_RETENTION_DAYS).toBe(30);
    expect(DEFAULT_MINIMUMS_BY_TARGET.escalations).toBe(90);
  });

  it('sets escalations like any other target, down to 0', () => {
    expect(configureRetentionMinimums({ escalations: 365 }).escalations).toBe(365);
    expect(configureRetentionMinimums({ escalations: 0 }).escalations).toBe(0);
  });

  it('sets each target on its own and keeps the default for the rest', () => {
    expect(configureRetentionMinimums({ jobs: 90, worker_streams: 60 })).toEqual({ engine_streams: 30, worker_streams: 60, jobs: 90, escalations: 90 });
    expect(minimumRetentionDays('jobs')).toBe(90);
  });

  it('allows 0 days', () => {
    configureRetentionMinimums({ engine_streams: 0 });
    expect(minimumRetentionDays('engine_streams')).toBe(0);
  });

  it('starts fresh on each configure', () => {
    configureRetentionMinimums({ jobs: 90 });
    configureRetentionMinimums({ worker_streams: 45 });
    expect(minimumRetentionDays('jobs')).toBe(30);
  });

  it('fails startup on an unknown target, so a typo never keeps the default silently', () => {
    expect(() => configureRetentionMinimums({ workers: 90 } as any)).toThrow(/workers is not a retention target/);
  });

  it('fails startup on a value that is not whole days from 0 to 3650', () => {
    for (const bad of [-1, 1.5, 3651, Number.NaN, '90' as any]) {
      expect(() => configureRetentionMinimums({ jobs: bad })).toThrow(/whole number of days from 0 to 3650/);
    }
  });
});
