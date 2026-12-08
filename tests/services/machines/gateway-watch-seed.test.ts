import { afterEach, describe, expect, it } from 'vitest';

import { WATCH_MATCH, WATCH_SEED } from '../../../services/machines/watch';
import { sleep, until } from '../../../services/machines/testing/wait';
import { PRESS, alarm, job, keysOf, parkRaw, parkWatch, presence, startWatchRig, type WatchRig } from '../../helpers/machine-watch-rig';
import { FLEET } from '../../../services/machines/testing/fake-long-tail';
import { lastItemAggregate } from '../../../services/machines/gateway/watch/spec-of';

let rig: WatchRig | undefined;
afterEach(async () => {
  await rig?.gateway.stop();
  rig = undefined;
});

describe('a watch opens with the machine as the gateway knows it', () => {
  it('seeds its first item with the last job event, alarms and presence', async () => {
    rig = await startWatchRig();
    presence(rig, true);
    job(rig, 'progress', { percent: 63 });
    alarm(rig, true, 'A-1', 'warning');
    await sleep(30);
    const row = parkWatch(rig, { take: { finished: {} } });
    await until(() => row.items.length === 1);
    expect(row.items[0]).toMatchObject({ itemKey: WATCH_SEED, actor: FLEET, payload: { kind: WATCH_SEED, online: true, alarms: ['A-1'], lastEvent: 'progress' } });
    expect(row.items[0].payload.lastJob).toMatchObject({ percent: 63, jobId: 'J1' });
  });

  it('sets level aggregates from the seed and counts nothing', async () => {
    rig = await startWatchRig();
    job(rig, 'progress', { percent: 63 });
    await sleep(30);
    const row = parkWatch(rig, {
      take: { finished: {} },
      aggregate: { percent: { from: 'progress.percent', reduce: 'latest' }, reports: { from: 'progress', reduce: 'count' } },
    });
    await until(() => row.items.length === 1);
    expect(lastItemAggregate(row.items)).toEqual({ percent: 63 });
  });

  it('resolves at once when an is condition already holds', async () => {
    rig = await startWatchRig();
    alarm(rig, true, 'A-1');
    await sleep(30);
    const row = parkWatch(rig, { until: { any: [{ on: 'finished' }, { is: { alarm: 'raised' } }] } });
    expect((await rig.lt.ended(row.id)).resolver_payload).toMatchObject({ machineId: PRESS, matched: 'is:alarm=raised' });
  });

  it('does not match an on condition with an event from before it opened', async () => {
    rig = await startWatchRig();
    job(rig, 'finished', { result: 'ok' });
    await sleep(30);
    const row = parkWatch(rig, { until: { on: 'finished' } });
    await until(() => row.items.length === 1);
    await sleep(30);
    expect(row.status).toBe('pending');
    expect(row.items[0].payload.lastEvent).toBe('finished');
  });
});

describe('a watch the line cannot serve', () => {
  const refused = async (r: WatchRig, id: string) => (await r.lt.ended(id)).resolver_payload;

  it('is resolved at once with the reason, unclaimed', async () => {
    rig = await startWatchRig();
    const row = parkRaw(rig, { watch: { take: { progress: { keep: ['nozzle'] } } } });
    expect(await refused(rig, row.id)).toEqual({
      machineId: PRESS, matched: WATCH_MATCH.REFUSED, aggregate: {}, refused: true, reason: 'take.progress names nozzle, which progress events do not carry',
    });
    expect(row.assigned_to).toBeUndefined();
    expect(keysOf(row)).toEqual([]);
  });

  it('refuses a watch parked on another machine’s role', async () => {
    rig = await startWatchRig();
    const row = parkRaw(rig, { watch: { take: { started: {} } } }, 'line-trim');
    expect((await refused(rig, row.id))?.reason).toBe('watches for press-01 are parked on line-bond, not line-trim');
  });

  it('refuses a machine the line does not have', async () => {
    rig = await startWatchRig();
    const row = parkRaw(rig, { machineId: 'lathe-09', watch: { take: { started: {} } } });
    expect((await refused(rig, row.id))?.reason).toBe('lathe-09 is not on site-1/line-1');
  });

  it('refuses a reducer the deployment did not register, and serves one it did', async () => {
    rig = await startWatchRig({ reducers: { spread: (prev, value) => Math.max(Number(prev ?? 0), Number(value)) } });
    const bad = parkRaw(rig, { watch: { aggregate: { x: { from: 'progress.percent', reduce: 'median' } }, until: { on: 'finished' } } });
    expect((await refused(rig, bad.id))?.reason).toBe('aggregate.x reduces with median; one of latest, first, max, min, count, sum, spread');
    const good = parkWatch(rig, { aggregate: { x: { from: 'progress.percent', reduce: 'spread' } }, until: { on: 'finished' } });
    await until(() => good.items.length === 1);
    job(rig, 'progress', { percent: 30 });
    job(rig, 'finished', { result: 'ok' });
    expect((await rig.lt.ended(good.id)).resolver_payload).toMatchObject({ aggregate: { x: 30 } });
  });
});
