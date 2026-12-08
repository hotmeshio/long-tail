import { afterEach, describe, expect, it } from 'vitest';

import { HANDOFF_WATCH_REFUSED } from '../../../services/machines/gateway/watch/handoff-watch';
import { sleep, until } from '../../../services/machines/testing/wait';
import { PRESS, alarm, job, keysOf, runningHandoff, startWatchRig, type WatchRig } from '../../helpers/machine-watch-rig';
import { FLEET } from '../../../services/machines/testing/fake-long-tail';
import { lastItemAggregate } from '../../../services/machines/gateway/watch/spec-of';

const JOB = 'U1-press-01';
let rig: WatchRig | undefined;
afterEach(async () => {
  await rig?.gateway.stop();
  rig = undefined;
});

const PCT_WATCH = { take: { progress: { key: 'pct:{step}', step: 50, keep: ['percent'] } }, aggregate: { peak: { from: 'progress.percent', reduce: 'max' } } };

describe('a handoff that names its own items', () => {
  it.each([
    ['in the envelope', {}, { watch: PCT_WATCH }],
    ['in metadata, as rows parked before', { watch: PCT_WATCH }, undefined],
  ])('takes what its watch %s names instead of the lifecycle notes, and still resolves on arrival', async (_where, metadata, envelope) => {
    rig = await startWatchRig({ pressAccepts: true, settings: { lifecycle: true } });
    const row = await runningHandoff(rig, metadata, envelope);
    job(rig, 'started', { jobId: JOB });
    for (const percent of [20, 55, 80]) job(rig, 'progress', { jobId: JOB, percent });
    await until(() => row.items.length === 1);
    await sleep(30);
    expect(keysOf(row)).toEqual(['pct:50']);
    expect(row.items[0]).toMatchObject({ actor: FLEET, payload: { percent: 55, kind: 'progress' } });
    job(rig, 'arrived', { jobId: JOB });
    const ended = await rig.lt.ended(row.id);
    expect(ended.resolver_payload).toMatchObject({ received: true, receiver: PRESS });
    expect(keysOf(ended)).toEqual(['pct:50', 'arrived:U1']);
    expect(lastItemAggregate(ended.items)).toEqual({ peak: 55 });
    expect(ended.metadata).not.toHaveProperty('aggregate');
  });

  it('takes alarms as it names them, and gets no paused notes', async () => {
    rig = await startWatchRig({ pressAccepts: true, settings: { lifecycle: true } });
    const row = await runningHandoff(rig, { watch: { take: { alarm: { key: 'stop:{alarmId}:{state}' } } } });
    alarm(rig, true, 'A-7', 'critical');
    alarm(rig, false, 'A-7', 'critical');
    await until(() => row.items.length === 2);
    await sleep(30);
    expect(keysOf(row)).toEqual(['stop:A-7:raised', 'stop:A-7:cleared']);
  });

  it('works with lifecycle notes off', async () => {
    rig = await startWatchRig({ pressAccepts: true });
    const row = await runningHandoff(rig, { watch: { take: { started: {} } } });
    job(rig, 'started', { jobId: JOB });
    await until(() => row.items.length === 1);
    expect(keysOf(row)).toEqual(['started:U1']);
  });

  it.each([
    [{ take: { started: {} }, until: { on: 'finished' } }, 'a handoff ends on its arrivals: its watch takes and aggregates, with no until or max'],
    [{ take: { arrived: {} } }, "a handoff's arrived items resolve it; its watch cannot take them"],
    [{ take: { started: { key: 'arrived:{unitId}' } } }, 'take.started.key arrived:{unitId} is a key that resolves the handoff'],
    [{ take: { started: { keep: ['slot'] } } }, 'take.started names slot, which started events do not carry'],
  ])('refuses %j with an item naming the reason, and still resolves', async (watch, reason) => {
    rig = await startWatchRig({ pressAccepts: true, settings: { lifecycle: true } });
    const row = await runningHandoff(rig, { watch });
    await until(() => row.items.length === 1);
    expect(row.items[0]).toMatchObject({ itemKey: HANDOFF_WATCH_REFUSED, payload: { reason } });
    job(rig, 'progress', { jobId: JOB, percent: 60 });
    job(rig, 'arrived', { jobId: JOB });
    expect(keysOf(await rig.lt.ended(row.id))).toEqual([HANDOFF_WATCH_REFUSED, 'arrived:U1']);
  });

  it('leaves a handoff without a watch to the lifecycle notes', async () => {
    rig = await startWatchRig({ pressAccepts: true, settings: { lifecycle: true } });
    const row = await runningHandoff(rig);
    job(rig, 'started', { jobId: JOB });
    job(rig, 'progress', { jobId: JOB, percent: 30 });
    await until(() => row.items.length === 2);
    expect(keysOf(row)).toEqual(['started:U1', 'progress:U1:25']);
  });
});
