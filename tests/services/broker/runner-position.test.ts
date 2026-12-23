import { describe, it, expect, afterEach } from 'vitest';

import { runnerRig, stopRigRunners } from '../../helpers/broker-runner-rig';
import { until } from '../../../services/machines/testing/wait';

afterEach(stopRigRunners);

describe('BrokerRunner position', () => {
  it('hands each pass the last saved position', async () => {
    const seen: unknown[] = [];
    const r = runnerRig(async (ctx) => {
      seen.push(ctx.position);
      await ctx.savePosition({ cursor: `c-${seen.length}` });
      return { again: seen.length < 3 };
    }, {}, { value: { cursor: 'c-0' } });
    r.runner.start();
    await until(() => seen.length === 3);
    expect(seen).toEqual([{ cursor: 'c-0' }, { cursor: 'c-1' }, { cursor: 'c-2' }]);
    expect(r.saves).toEqual([{ cursor: 'c-1' }, { cursor: 'c-2' }, { cursor: 'c-3' }]);
  });

  it('saves a returned position after the pass', async () => {
    const seen: unknown[] = [];
    const r = runnerRig(async (ctx) => {
      seen.push(ctx.position);
      return { position: { offset: seen.length * 10 }, again: seen.length < 2 };
    });
    r.runner.start();
    await until(() => seen.length === 2);
    expect(seen).toEqual([null, { offset: 10 }]);
  });

  it('a returned position that fails to save fails the pass and keeps the old one', async () => {
    let fail = true;
    const seen: unknown[] = [];
    const r = runnerRig(async (ctx) => {
      seen.push(ctx.position);
      return { position: { offset: 99 } };
    }, {}, {
      value: { offset: 1 },
      save: async () => {
        if (fail) throw new Error('database unreachable');
        return true;
      },
    });
    r.runner.start();
    await until(() => r.reports.some((s) => s.state === 'backing-off'));
    expect(r.reports.find((s) => s.state === 'backing-off')!.lastError).toBe('database unreachable');
    fail = false;
    await until(() => seen.length === 2);
    expect(seen).toEqual([{ offset: 1 }, { offset: 1 }]);
  });

  it('a save under a stale term deposes the runner and fails the pass', async () => {
    const r = runnerRig(async (ctx) => {
      await ctx.savePosition({ cursor: 'late' });
    }, {}, { save: async () => false });
    r.runner.start();
    await until(() => r.deposed.length === 1);
    expect(r.deposed).toEqual(['print']);
    await until(() => r.reports.some((s) => s.state === 'backing-off'));
    expect(r.reports.find((s) => s.state === 'backing-off')!.lastError).toBe('broker "print" no longer holds its term; position not saved');
  });

  it('a pass that edits its position in place changes nothing saved', async () => {
    const seen: unknown[] = [];
    const r = runnerRig(async (ctx) => {
      seen.push(structuredClone(ctx.position));
      (ctx.position as { ids: string[] }).ids.push('x');
      return { again: seen.length < 2 };
    }, {}, { value: { ids: [] } });
    r.runner.start();
    await until(() => seen.length === 2);
    expect(seen).toEqual([{ ids: [] }, { ids: [] }]);
  });

  it('a pass aborted at its timeout keeps no returned position', async () => {
    const r = runnerRig(async (ctx) => {
      await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve));
      return { position: { cursor: 'after-abort' } };
    });
    r.runner.start();
    await until(() => r.reports.some((s) => s.state === 'backing-off'), 2_000);
    expect(r.saves).toEqual([]);
  });

  it('refuses a save when the runner has no position store', async () => {
    const r = runnerRig(async (ctx) => {
      await ctx.savePosition(1);
    }, {}, null);
    r.runner.start();
    await until(() => r.reports.some((s) => s.state === 'backing-off'));
    expect(r.reports.find((s) => s.state === 'backing-off')!.lastError).toBe('broker "print" has no position store on this runner');
  });
});
