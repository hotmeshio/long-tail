import { afterEach, describe, expect, it } from 'vitest';

import { WATCH_SEED } from '../../../services/machines/watch';
import { sleep, until } from '../../../services/machines/testing/wait';
import { job, keysOf, parkWatch, startWatchRig, type WatchRig } from '../../helpers/machine-watch-rig';

let rig: WatchRig | undefined;
afterEach(async () => {
  await rig?.gateway.stop();
  rig = undefined;
});

describe('a watch across a takeover', () => {
  it('keeps its items, its aggregates and its count, and is not seeded again', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, {
      take: { started: { key: 'started:{unitId}' }, progress: { key: 'progress:{step}', step: 50 } },
      aggregate: { percent: { from: 'progress.percent', reduce: 'latest' } },
      max: 3,
    });
    await until(() => row.items.length === 1);
    job(rig, 'started');
    job(rig, 'progress', { percent: 55 });
    await until(() => row.items.length === 3);
    await rig.gateway.stop();
    rig.gateway = await rig.start();
    await sleep(30);
    expect(keysOf(row)).toEqual([WATCH_SEED, 'started:U1', 'progress:50']);
    expect(row.status).toBe('pending');
    job(rig, 'progress', { percent: 99 });
    job(rig, 'finished', { result: 'ok' });
    await sleep(30);
    expect(row.status).toBe('pending');
    // The third item ends it: max counts the items taken before the takeover.
    job(rig, 'started', { unitId: 'U2', jobId: 'J2' });
    expect((await rig.lt.ended(row.id)).resolver_payload).toMatchObject({ matched: 'max', aggregate: { percent: 99 } });
  });

  it('counts after from when the row was created', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, { until: { after: '1500ms' } });
    await until(() => row.items.length === 1);
    await rig.gateway.stop();
    await sleep(600);
    rig.gateway = await rig.start();
    const ended = await rig.lt.ended(row.id, 3_000);
    expect(ended.resolver_payload).toMatchObject({ matched: 'after:1500ms' });
  });
});
