import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { Wake, type PassWaiter } from '../../../services/broker/wake';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const waiter = (): PassWaiter => ({ resolve: vi.fn(), reject: vi.fn() });

async function settledAfter(ms: number, promise: Promise<unknown>): Promise<unknown> {
  let value: unknown = 'unsettled';
  void promise.then((v) => { value = v; });
  await vi.advanceTimersByTimeAsync(ms);
  return value;
}

describe('Wake with a wake ask', () => {
  it('folds a wake under the gap and reports it over an event and again', async () => {
    const wake = new Wake(1_000, () => Date.now());
    wake.markStart();
    wake.ask('again');
    wake.ask('wake');
    wake.ask('event');
    const next = wake.next(30_000);
    expect(await settledAfter(999, next)).toBe('unsettled');
    expect(await settledAfter(1, next)).toBe('wake');
  });

  it('hands each waiter to the first pass that starts after its ask', () => {
    const wake = new Wake(1_000, () => Date.now());
    expect(wake.markStart()).toEqual([]);
    const first = waiter();
    wake.ask('wake', first);
    const second = waiter();
    wake.ask('event', second);
    expect(wake.markStart()).toEqual([first, second]);
    expect(wake.markStart()).toEqual([]);
  });

  it('drops a waiter no pass has taken', () => {
    const wake = new Wake(1_000, () => Date.now());
    const kept = waiter();
    const dropped = waiter();
    wake.ask('wake', kept);
    wake.ask('wake', dropped);
    wake.drop(dropped);
    expect(wake.markStart()).toEqual([kept]);
  });

  it('cancel returns the waiters no pass took', async () => {
    const wake = new Wake(1_000, () => Date.now());
    wake.markStart();
    const pending = waiter();
    wake.ask('wake', pending);
    const next = wake.next(30_000);
    expect(wake.cancel()).toEqual([pending]);
    expect(await settledAfter(0, next)).toBeNull();
    expect(wake.markStart()).toEqual([]);
  });
});
