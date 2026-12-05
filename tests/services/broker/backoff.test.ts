import { describe, it, expect } from 'vitest';

import { Backoff } from '../../../services/broker/backoff';

describe('Backoff', () => {
  it('doubles from min up to max', () => {
    const backoff = new Backoff(1_000, 6_000);
    expect([backoff.next(), backoff.next(), backoff.next(), backoff.next(), backoff.next()]).toEqual([1_000, 2_000, 4_000, 6_000, 6_000]);
  });

  it('returns to min after a reset', () => {
    const backoff = new Backoff(100, 1_000);
    backoff.next();
    backoff.next();
    backoff.reset();
    expect(backoff.next()).toBe(100);
  });

  it('stays at max however many passes fail', () => {
    const backoff = new Backoff(1, 8);
    for (let i = 0; i < 5_000; i++) backoff.next();
    expect(backoff.next()).toBe(8);
  });

  it('waits a constant time when min equals max', () => {
    const backoff = new Backoff(500, 500);
    expect([backoff.next(), backoff.next()]).toEqual([500, 500]);
  });
});
