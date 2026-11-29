import { describe, it, expect } from 'vitest';

import {
  attributesPerJob, budgetCap, halveBatch, initialBatch, nextBatchSize, restMs,
} from '../../../services/retention/pacing';
import { DEFAULT_PACING } from '../../../services/retention/policy';

describe('budgetCap', () => {
  it('counts attribute rows into a job batch', () => {
    expect(budgetCap('jobs', DEFAULT_PACING, 249)).toBe(100);
    expect(budgetCap('jobs', DEFAULT_PACING, null)).toBe(Math.floor(25_000 / 251));
  });

  it('caps streams by the row budget and the stream ceiling', () => {
    expect(budgetCap('worker_streams', DEFAULT_PACING, null)).toBe(20_000);
    expect(budgetCap('engine_streams', { ...DEFAULT_PACING, maxRowsPerBatch: 5_000 }, null)).toBe(5_000);
  });

  it('never drops below one', () => {
    expect(budgetCap('jobs', { ...DEFAULT_PACING, maxRowsPerBatch: 1_000 }, 100_000)).toBe(1);
  });
});

describe('nextBatchSize', () => {
  it('halves a slow batch', () => {
    expect(nextBatchSize(100, 500, 300, 1_000)).toBe(50);
  });

  it('grows a quick batch by half, up to the cap', () => {
    expect(nextBatchSize(100, 100, 300, 1_000)).toBe(150);
    expect(nextBatchSize(900, 100, 300, 1_000)).toBe(1_000);
  });

  it('holds a batch near target and respects a lowered cap', () => {
    expect(nextBatchSize(100, 300, 300, 1_000)).toBe(100);
    expect(nextBatchSize(100, 300, 300, 40)).toBe(40);
  });

  it('never returns less than one', () => {
    expect(nextBatchSize(1, 10_000, 300, 1_000)).toBe(1);
    expect(halveBatch(1)).toBe(1);
  });
});

describe('initialBatch, restMs, attributesPerJob', () => {
  it('starts small and under the cap', () => {
    expect(initialBatch('jobs', 100)).toBe(25);
    expect(initialBatch('worker_streams', 500)).toBe(500);
  });

  it('rests for the last batch time times the ratio', () => {
    expect(restMs(200, DEFAULT_PACING)).toBe(200);
    expect(restMs(200, { ...DEFAULT_PACING, restRatio: 0 })).toBe(0);
  });

  it('measures attribute rows per job', () => {
    expect(attributesPerJob(0, 0)).toBeNull();
    expect(attributesPerJob(10, 2_370)).toBe(237);
  });
});
