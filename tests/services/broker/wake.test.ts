import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { eventRegistry } from '../../../lib/events';
import { CallbackEventAdapter } from '../../../lib/events/callback';
import { Wake, roleEventPattern, subscribeRoles } from '../../../services/broker/wake';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  eventRegistry.clear();
});

function wakeWithGap(minGapMs: number): Wake {
  return new Wake(minGapMs, () => Date.now());
}

async function settledAfter(ms: number, promise: Promise<unknown>): Promise<unknown> {
  let value: unknown = 'unsettled';
  void promise.then((v) => { value = v; });
  await vi.advanceTimersByTimeAsync(ms);
  return value;
}

describe('Wake', () => {
  it('wakes on the interval when nothing asks', async () => {
    const wake = wakeWithGap(1_000);
    wake.markStart();
    const next = wake.next(30_000);
    expect(await settledAfter(29_999, next)).toBe('unsettled');
    expect(await settledAfter(1, next)).toBe('interval');
  });

  it('folds a burst of events into one wake at the end of the gap', async () => {
    const wake = wakeWithGap(1_000);
    wake.markStart();
    const next = wake.next(30_000);
    for (let i = 0; i < 500; i++) wake.ask('event');
    expect(await settledAfter(999, next)).toBe('unsettled');
    expect(await settledAfter(1, next)).toBe('event');
    wake.markStart();
    expect(await settledAfter(5_000, wake.next(30_000))).toBe('unsettled');
  });

  it('wakes at once when the gap has already passed', async () => {
    const wake = wakeWithGap(1_000);
    wake.markStart();
    const next = wake.next(30_000);
    await vi.advanceTimersByTimeAsync(4_000);
    wake.ask('event');
    expect(await settledAfter(0, next)).toBe('event');
  });

  it('keeps an ask made during a pass for the wait that follows', async () => {
    const wake = wakeWithGap(1_000);
    wake.markStart();
    wake.ask('event');
    await vi.advanceTimersByTimeAsync(400);
    const next = wake.next(30_000);
    expect(await settledAfter(599, next)).toBe('unsettled');
    expect(await settledAfter(1, next)).toBe('event');
  });

  it('a pass answers every ask made before it started', async () => {
    const wake = wakeWithGap(1_000);
    wake.ask('event');
    wake.markStart();
    expect(await settledAfter(5_000, wake.next(30_000))).toBe('unsettled');
  });

  it('throttles again the same way and reports an event over again', async () => {
    const wake = wakeWithGap(1_000);
    wake.markStart();
    wake.ask('again');
    const next = wake.next(30_000);
    expect(await settledAfter(999, next)).toBe('unsettled');
    expect(await settledAfter(1, next)).toBe('again');
    wake.markStart();
    wake.ask('event');
    wake.ask('again');
    expect(await settledAfter(1_000, wake.next(30_000))).toBe('event');
  });

  it('cancel ends the wait with null and drops what was asked', async () => {
    const wake = wakeWithGap(1_000);
    wake.markStart();
    wake.ask('event');
    const next = wake.next(30_000);
    wake.cancel();
    expect(await settledAfter(0, next)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('subscribeRoles', () => {
  it('builds one subject pattern per role', () => {
    expect(roleEventPattern('print-operator')).toBe('system.escalation.print-operator.>');
  });

  it('is inert when no callback adapter is registered', () => {
    expect(() => subscribeRoles(['need'], () => undefined)()).not.toThrow();
  });

  it('calls back for the declared roles until unsubscribed', async () => {
    eventRegistry.register(new CallbackEventAdapter());
    let seen = 0;
    const off = subscribeRoles(['need', 'offer'], () => { seen += 1; });
    const event = (role: string) => ({ type: `system.escalation.${role}.created`, source: 'test', timestamp: new Date().toISOString(), data: {} });
    await eventRegistry.publish(event('need') as any);
    await eventRegistry.publish(event('offer') as any);
    await eventRegistry.publish(event('other') as any);
    expect(seen).toBe(2);
    off();
    await eventRegistry.publish(event('need') as any);
    expect(seen).toBe(2);
  });
});
