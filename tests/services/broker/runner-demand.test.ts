import { describe, it, expect, afterEach } from 'vitest';

import { runnerRig, stopRigRunners } from '../../helpers/broker-runner-rig';
import { sleep, until } from '../../../services/machines/testing/wait';

afterEach(stopRigRunners);

/** A pass that waits until released. */
function gate() {
  let open = () => {};
  const shut = () => new Promise<void>((resolve) => { open = resolve; });
  return { shut, release: () => open() };
}

const settledState = (promise: Promise<unknown>) => {
  const seen = { state: 'pending' as 'pending' | 'resolved' | 'rejected', value: undefined as unknown };
  promise.then((v) => { seen.state = 'resolved'; seen.value = v; }, (e) => { seen.state = 'rejected'; seen.value = e; });
  return seen;
};

describe('BrokerRunner.demandPass', () => {
  it('resolves with what the next pass did', async () => {
    const r = runnerRig(async () => ({ counts: { read: 4 }, idle: true }), {}, { value: { cursor: 'c-7' } });
    r.runner.start();
    await until(() => r.wakes.length === 1);
    const result = await r.runner.demandPass().result;
    expect(result).toEqual({
      name: 'print', wokenBy: 'wake', ok: true, counts: { read: 4 }, again: false, idle: true,
      position: { cursor: 'c-7' }, error: null,
    });
  });

  it('is answered by the pass after the one in flight', async () => {
    const g = gate();
    let n = 0;
    const r = runnerRig(async () => {
      n += 1;
      if (n === 1) await g.shut();
      return { counts: { pass: n } };
    }, { timeout: '5s' });
    r.runner.start();
    await until(() => r.wakes.length === 1);
    const demand = r.runner.demandPass();
    g.release();
    expect((await demand.result).counts).toEqual({ pass: 2 });
  });

  it('reports a failed pass as not ok', async () => {
    let n = 0;
    const r = runnerRig(async () => {
      if (++n === 2) throw new Error('feed down');
    });
    r.runner.start();
    await until(() => r.wakes.length === 1);
    expect(await r.runner.demandPass().result).toMatchObject({ ok: false, error: 'feed down', wokenBy: 'wake' });
  });

  it('a demand during backoff is answered by the retry pass', async () => {
    let n = 0;
    const r = runnerRig(async () => {
      if (++n === 1) throw new Error('feed down');
      return { counts: { read: 1 } };
    }, { backoff: { min: '80ms', max: '80ms' } });
    r.runner.start();
    await until(() => r.reports.some((s) => s.state === 'backing-off'));
    expect(await r.runner.demandPass().result).toMatchObject({ ok: true, wokenBy: 'retry', counts: { read: 1 } });
  });

  it('abandon refuses a waiter on the pass in flight and one still pending', async () => {
    const g = gate();
    let n = 0;
    const r = runnerRig(async () => {
      if (++n === 2) await g.shut();
    }, { timeout: '5s' });
    r.runner.start();
    await until(() => r.wakes.length === 1);
    const onFlight = settledState(r.runner.demandPass().result);
    await until(() => r.wakes.length === 2);
    const pending = settledState(r.runner.demandPass().result);
    r.runner.abandon();
    g.release();
    await until(() => onFlight.state !== 'pending' && pending.state !== 'pending');
    expect([onFlight.state, pending.state]).toEqual(['rejected', 'rejected']);
    expect((pending.value as Error).message).toBe('broker "print" stopped running on this container');
  });

  it('a cancelled demand is never answered', async () => {
    const r = runnerRig(async () => undefined, { minGap: '40ms' });
    r.runner.start();
    await until(() => r.wakes.length === 1);
    const demand = r.runner.demandPass();
    const seen = settledState(demand.result);
    demand.cancel();
    await until(() => r.wakes.length === 2);
    await sleep(20);
    expect(seen.state).toBe('pending');
  });

  it('refuses at once after the runner stops', async () => {
    const r = runnerRig(async () => undefined);
    r.runner.start();
    await r.runner.stop();
    await expect(r.runner.demandPass().result).rejects.toThrow('stopped running');
  });
});
