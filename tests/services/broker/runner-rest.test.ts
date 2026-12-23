import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { runnerRig, stopRigRunners } from '../../helpers/broker-runner-rig';
import type { BrokerPass } from '../../../types/broker';

// Fake clocks make the waits exact: a pass takes no time, so pass starts land on the waits.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
});
afterEach(async () => {
  await stopRigRunners();
  vi.useRealTimers();
});

const REST = { every: '1s', rest: '8s', minGap: '10ms', timeout: '5s', backoff: { min: '10ms', max: '10ms' } };

/** Pass starts, in ms from the first, for a run whose passes answer from `passes` in turn. */
async function startsOver(ms: number, passes: Array<() => BrokerPass | void>, config = REST) {
  const starts: number[] = [];
  let n = 0;
  const rig = runnerRig(async () => {
    starts.push(Date.now());
    const pass = passes[Math.min(n++, passes.length - 1)];
    return pass();
  }, config);
  rig.runner.start();
  await vi.advanceTimersByTimeAsync(ms);
  return starts.map((t) => t - starts[0]);
}

const idle = () => ({ idle: true });
const busy = () => ({ counts: { taken: 1 } });

describe('BrokerRunner rest', () => {
  it('doubles the wait from every up to rest while passes are idle', async () => {
    expect(await startsOver(24_000, [idle])).toEqual([0, 1_000, 3_000, 7_000, 15_000, 23_000]);
  });

  it('returns to every after a pass that finds work', async () => {
    expect(await startsOver(10_000, [idle, idle, idle, busy, idle])).toEqual([0, 1_000, 3_000, 7_000, 8_000, 9_000]);
  });

  it('keeps every fixed when rest is unset', async () => {
    const { rest: _rest, ...fixed } = REST;
    expect(await startsOver(3_500, [idle], fixed as typeof REST)).toEqual([0, 1_000, 2_000, 3_000]);
  });

  it('a wake cuts a long rest short and the wait starts over', async () => {
    const starts: number[] = [];
    const rig = runnerRig(async () => { starts.push(Date.now()); return idle(); }, REST);
    rig.runner.start();
    await vi.advanceTimersByTimeAsync(7_500);
    expect(starts.map((t) => t - starts[0])).toEqual([0, 1_000, 3_000, 7_000]);
    rig.runner.askWake();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(rig.wakes).toEqual(['start', 'interval', 'interval', 'interval', 'wake', 'interval']);
    expect(starts[5] - starts[4]).toBe(1_000);
  });

  it('a failed pass starts the wait over', async () => {
    let n = 0;
    const starts: number[] = [];
    const rig = runnerRig(async () => {
      starts.push(Date.now());
      if (++n === 4) throw new Error('feed down');
      return idle();
    }, REST);
    rig.runner.start();
    await vi.advanceTimersByTimeAsync(8_100);
    expect(rig.wakes).toEqual(['start', 'interval', 'interval', 'interval', 'retry', 'interval']);
    expect(starts[5] - starts[4]).toBe(1_000);
  });
});
