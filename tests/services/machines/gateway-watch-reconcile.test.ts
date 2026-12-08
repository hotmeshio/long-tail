import { afterEach, describe, expect, it } from 'vitest';

import { WATCH_SEED } from '../../../services/machines/watch';
import { sleep, until } from '../../../services/machines/testing/wait';
import { job, keysOf, parkRaw, parkWatch, startWatchRig, type WatchRig } from '../../helpers/machine-watch-rig';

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

  it('restores its running values from its newest item', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, {
      take: { progress: { key: 'progress:{step}', step: 50 } },
      aggregate: { peak: { from: 'progress.percent', reduce: 'max' } },
      until: { on: 'finished' },
    });
    await until(() => row.items.length === 1);
    job(rig, 'progress', { percent: 80 });
    await until(() => row.items.length === 2);
    await rig.gateway.stop();
    rig.gateway = await rig.start();
    await sleep(30);
    job(rig, 'progress', { percent: 40, jobId: 'J2' });
    job(rig, 'finished', { result: 'ok' });
    const ended = await rig.lt.ended(row.id);
    expect(ended.resolver_payload).toMatchObject({ matched: 'on:finished', aggregate: { peak: 80 } });
    expect(ended.metadata).not.toHaveProperty('aggregate');
  });

  it('restores a row parked with its spec and running values in metadata, and resolves it', async () => {
    rig = await startWatchRig();
    await rig.gateway.stop();
    const row = parkRaw(rig, {
      watch: { aggregate: { peak: { from: 'progress.percent', reduce: 'max' } }, until: { on: 'finished' } },
      aggregate: { peak: 80 },
    });
    row.items.push({ itemKey: WATCH_SEED, payload: { kind: WATCH_SEED }, actor: 'fleet' });
    rig.gateway = await rig.start();
    await sleep(30);
    job(rig, 'progress', { percent: 40 });
    job(rig, 'finished', { result: 'ok' });
    const ended = await rig.lt.ended(row.id);
    expect(ended.resolver_payload).toMatchObject({ matched: 'on:finished', aggregate: { peak: 80 } });
    expect(keysOf(ended)).toEqual([WATCH_SEED]);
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
