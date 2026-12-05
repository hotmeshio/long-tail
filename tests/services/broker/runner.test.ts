import { describe, it, expect, afterEach } from 'vitest';

import { resolveBrokers } from '../../../services/broker/config';
import { BrokerRunner, type RunnerDeps } from '../../../services/broker/runner';
import type { BrokerSnapshot } from '../../../services/broker/status';
import { sleep, until } from '../../../services/machines/testing/wait';
import type { BrokerContext, BrokerPass, LTBrokerConfig } from '../../../types/broker';

interface Rig {
  runner: BrokerRunner;
  wakes: string[];
  reports: Array<BrokerSnapshot & { now: boolean }>;
  stuck: string[];
  emit: () => void;
  subscribed: () => number;
}

const live: BrokerRunner[] = [];
afterEach(async () => {
  for (const runner of live.splice(0)) await runner.stop();
});

function rig(run: (ctx: BrokerContext) => Promise<BrokerPass | void>, config: Partial<LTBrokerConfig> = {}): Rig {
  const [broker] = resolveBrokers([{
    name: 'print', roles: ['need'], every: '10s', minGap: '20ms', timeout: '60ms', backoff: { min: '10ms', max: '40ms' }, ...config,
    run: async (ctx) => {
      wakes.push(ctx.wokenBy);
      return run(ctx);
    },
  }]);
  const wakes: string[] = [];
  const reports: Rig['reports'] = [];
  const stuck: string[] = [];
  const listeners = new Set<() => void>();
  const deps: RunnerDeps = {
    lt: {} as RunnerDeps['lt'],
    subscribe: (_roles, onEvent) => {
      listeners.add(onEvent);
      return () => listeners.delete(onEvent);
    },
    report: (_name, snapshot, opts) => reports.push({ ...snapshot, now: opts?.now === true }),
    onStuck: (name) => stuck.push(name),
  };
  const runner = new BrokerRunner(broker, deps);
  live.push(runner);
  return { runner, wakes, reports, stuck, emit: () => listeners.forEach((l) => l()), subscribed: () => listeners.size };
}

describe('BrokerRunner', () => {
  it('runs the first pass at start, then waits', async () => {
    const r = rig(async () => ({ counts: { bound: 2 } }));
    r.runner.start();
    await until(() => r.reports.some((s) => s.state === 'waiting'));
    expect(r.wakes).toEqual(['start']);
    expect(r.reports[0]).toMatchObject({ state: 'running', now: true });
    expect(r.reports[1]).toMatchObject({ state: 'waiting', counts: { bound: 2 }, consecutiveFailures: 0, lastError: null });
    expect(r.reports[1].lastOkAt).toBeInstanceOf(Date);
  });

  it('folds an event burst into one pass', async () => {
    const r = rig(async () => undefined);
    r.runner.start();
    await until(() => r.wakes.length === 1);
    for (let i = 0; i < 200; i++) r.emit();
    await until(() => r.wakes.length === 2);
    await sleep(80);
    expect(r.wakes).toEqual(['start', 'event']);
  });

  it('never overlaps a pass with the next', async () => {
    let active = 0;
    let most = 0;
    const r = rig(async () => {
      most = Math.max(most, ++active);
      await sleep(15);
      active -= 1;
      return { again: true };
    }, { minGap: '1ms' });
    r.runner.start();
    const burst = setInterval(r.emit, 2);
    await until(() => r.wakes.length >= 5, 2_000);
    clearInterval(burst);
    expect(most).toBe(1);
  });

  it('runs again after the gap when a pass asks for it', async () => {
    let passes = 0;
    const r = rig(async () => ({ again: ++passes < 3 }));
    r.runner.start();
    await until(() => r.wakes.length === 3);
    await sleep(60);
    expect(r.wakes).toEqual(['start', 'again', 'again']);
  });

  it('wakes on the interval', async () => {
    const r = rig(async () => undefined, { every: '30ms' });
    r.runner.start();
    await until(() => r.wakes.length === 2);
    expect(r.wakes[1]).toBe('interval');
  });

  it('backs off after a failed pass and recovers', async () => {
    let passes = 0;
    const r = rig(async () => {
      if (++passes <= 2) throw new Error(`cloud unreachable ${passes}`);
    });
    r.runner.start();
    await until(() => r.reports.some((s) => s.state === 'waiting'), 2_000);
    expect(r.wakes).toEqual(['start', 'retry', 'retry']);
    const backing = r.reports.filter((s) => s.state === 'backing-off');
    expect(backing.map((s) => [s.consecutiveFailures, s.lastError, s.now])).toEqual([
      [1, 'cloud unreachable 1', true],
      [2, 'cloud unreachable 2', false],
    ]);
    const waiting = r.reports.find((s) => s.state === 'waiting')!;
    expect(waiting).toMatchObject({ consecutiveFailures: 0, lastError: null, now: true });
  });

  it('survives a pass that throws a non-error', async () => {
    let passes = 0;
    const r = rig(async () => {
      if (++passes === 1) throw 'plain string';
    });
    r.runner.start();
    await until(() => r.wakes.length === 2);
    expect(r.reports.find((s) => s.state === 'backing-off')!.lastError).toBe('plain string');
  });

  it('aborts a pass at the timeout and counts it failed', async () => {
    let aborted = false;
    let passes = 0;
    const r = rig(async (ctx) => {
      if (++passes > 1) return;
      await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => {
        aborted = true;
        resolve();
      }));
    });
    r.runner.start();
    await until(() => r.wakes.length === 2, 2_000);
    expect(aborted).toBe(true);
    expect(r.reports.find((s) => s.state === 'backing-off')!.lastError).toBe('pass timed out after 60ms');
    expect(r.stuck).toEqual([]);
  });

  it('reports a pass that ignores its abort as stuck and runs no further pass', async () => {
    let release = () => {};
    const r = rig(() => new Promise<void>((resolve) => { release = resolve; }));
    r.runner.start();
    await until(() => r.stuck.length === 1, 2_000);
    await sleep(80);
    expect(r.wakes).toEqual(['start']);
    expect(r.runner.abandon()).toBeInstanceOf(Promise);
    release();
  });

  it('stop aborts the pass in flight, unsubscribes and ends the loop', async () => {
    let aborted = false;
    const r = rig((ctx) => new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => {
      aborted = true;
      resolve();
    })), { timeout: '5s' });
    r.runner.start();
    await until(() => r.wakes.length === 1);
    expect(r.subscribed()).toBe(1);
    await r.runner.stop();
    expect(aborted).toBe(true);
    expect(r.subscribed()).toBe(0);
    const reported = r.reports.length;
    r.emit();
    await sleep(50);
    expect(r.wakes).toEqual(['start']);
    expect(r.reports).toHaveLength(reported);
  });

  it('stop during a backoff wait returns without another pass', async () => {
    const r = rig(async () => { throw new Error('down'); }, { backoff: { min: '5s', max: '5s' } });
    r.runner.start();
    await until(() => r.reports.some((s) => s.state === 'backing-off'));
    const started = performance.now();
    await r.runner.stop();
    expect(performance.now() - started).toBeLessThan(500);
    expect(r.wakes).toEqual(['start']);
  });

  it('subscribes to nothing when it declares no roles', async () => {
    const r = rig(async () => undefined, { roles: [] });
    r.runner.start();
    await until(() => r.wakes.length === 1);
    expect(r.subscribed()).toBe(0);
  });
});
