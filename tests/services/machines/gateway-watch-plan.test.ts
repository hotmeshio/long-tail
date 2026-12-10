import { afterEach, describe, expect, it } from 'vitest';

import { WATCH_MATCH, WATCH_SEED } from '../../../services/machines/watch';
import { until } from '../../../services/machines/testing/wait';
import { PRESS, alarm, job, keysOf, parkWatch, startWatchRig, type WatchRig } from '../../helpers/machine-watch-rig';
import { FLEET } from '../../../services/machines/testing/fake-long-tail';
import { lastItemAggregate } from '../../../services/machines/gateway/watch/spec-of';

let rig: WatchRig | undefined;
afterEach(async () => {
  await rig?.gateway.stop();
  rig = undefined;
});

const opened = async (r: WatchRig, id: string) => until(() => r.lt.rows.get(id)?.items.some((i) => i.itemKey === WATCH_SEED));

describe('a machine watch', () => {
  it('stays unclaimed and takes the events it names, under its keys, as the fleet account', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, { take: { started: { key: 'started' }, stage: { key: 'stage:{stage}' } } });
    await opened(rig, row.id);
    expect(row.assigned_to).toBeUndefined();
    expect(rig.lt.calls.some((c) => c.verb === 'claim' && c.id === row.id)).toBe(false);
    job(rig, 'started');
    job(rig, 'progress', { stage: 'heating' });
    job(rig, 'progress', { percent: 40 });
    await until(() => row.items.length === 3);
    expect(keysOf(row)).toEqual([WATCH_SEED, 'started', 'stage:heating']);
    expect(row.items.every((i) => i.actor === FLEET)).toBe(true);
  });

  it('keeps only the fields it names, and takes progress once per step', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, { take: { progress: { key: 'progress:{step}', step: 25, keep: ['percent', 'detail.layer'] } } });
    await opened(rig, row.id);
    for (const percent of [10, 26, 30, 51, 99]) job(rig, 'progress', { percent, detail: { layer: percent, nozzleC: 220 } });
    await until(() => row.items.length === 4);
    expect(keysOf(row)).toEqual([WATCH_SEED, 'progress:25', 'progress:50', 'progress:75']);
    expect(row.items[1].payload).toEqual({ percent: 26, detail: { layer: 26 }, kind: 'progress' });
  });

  it('keeps its aggregates on its items, off metadata, and resolves with them when its until holds', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, {
      take: { finished: { key: 'finished' } },
      aggregate: { percent: { from: 'progress.percent', reduce: 'latest' }, peak: { from: 'progress.detail.bedC', reduce: 'max' } },
      until: { on: 'finished' },
    });
    await opened(rig, row.id);
    job(rig, 'progress', { percent: 40, detail: { bedC: 61 } });
    job(rig, 'progress', { percent: 80, detail: { bedC: 58 } });
    job(rig, 'finished', { result: 'ok' });
    const ended = await rig.lt.ended(row.id);
    expect(ended.resolver_payload).toEqual({ machineId: PRESS, matched: 'on:finished', aggregate: { percent: 80, peak: 61 } });
    expect(ended.resolved_by).toBe(FLEET);
    expect(lastItemAggregate(ended.items)).toEqual({ percent: 80, peak: 61 });
    expect(ended.metadata).not.toHaveProperty('aggregate');
    expect(ended.metadata).not.toHaveProperty('watch');
  });

  it('resolves at max items', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, { take: { alarm: {} }, max: 2 });
    await opened(rig, row.id);
    alarm(rig, true, 'A-1');
    alarm(rig, true, 'A-2');
    const ended = await rig.lt.ended(row.id);
    expect(ended.resolver_payload).toMatchObject({ matched: WATCH_MATCH.MAX });
    expect(keysOf(ended)).toEqual([WATCH_SEED, 'alarm:A-1:raised:2026-12-03T10:00:00.000Z', 'alarm:A-2:raised:2026-12-03T10:00:00.000Z']);
  });

  it('counts only the events its when matches', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, { aggregate: { raised: { from: 'alarm', reduce: 'count', when: { state: 'raised' } } }, until: { aggregate: 'raised', gte: 2 } });
    await opened(rig, row.id);
    alarm(rig, true, 'A-1');
    alarm(rig, false, 'A-1');
    alarm(rig, true, 'A-2');
    const ended = await rig.lt.ended(row.id);
    expect(ended.resolver_payload).toMatchObject({ matched: 'aggregate:raised>=2', aggregate: { raised: 2 } });
  });

  it('reads a message delivered again once', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, { aggregate: { arrivals: { from: 'arrived', reduce: 'count' } }, take: { started: {} } });
    await opened(rig, row.id);
    // No handoff carries U9, so the gateway naks the arrival and it comes back.
    job(rig, 'arrived', { unitId: 'U9' });
    await new Promise((r) => setTimeout(r, 150));
    job(rig, 'started');
    await until(() => row.items.length === 2);
    expect(rig.lt.calls.filter((c) => c.verb === 'accumulate' && c.id === row.id).length).toBe(2);
    expect(lastItemAggregate(row.items)).toEqual({ arrivals: 1 });
  });

  it('bound to a job, reads only that job’s events', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, { jobId: 'J2', take: { started: { key: 'started:{jobId}' } }, until: { on: 'finished' } });
    await opened(rig, row.id);
    job(rig, 'started', { jobId: 'J1' });
    job(rig, 'finished', { jobId: 'J1', result: 'ok' });
    job(rig, 'started', { jobId: 'J2' });
    await until(() => row.items.length === 2);
    expect(row.status).toBe('pending');
    job(rig, 'finished', { jobId: 'J2', result: 'ok' });
    expect((await rig.lt.ended(row.id)).resolver_payload).toMatchObject({ matched: 'on:finished' });
    expect(keysOf(row)).toEqual([WATCH_SEED, 'started:J2']);
  });

  it('bound to a job, reads that job’s event heard before the row opened', async () => {
    rig = await startWatchRig();
    job(rig, 'withdrawn', { jobId: 'J3', reason: 'INVALID_PAYLOAD' });
    await new Promise((r) => setTimeout(r, 40));
    const row = parkWatch(rig, { jobId: 'J3', take: { withdrawn: { key: 'withdrawn', keep: ['reason'] } }, until: { any: [{ on: 'arrived' }, { on: 'withdrawn' }] } });
    const ended = await rig.lt.ended(row.id);
    expect(ended.resolver_payload).toMatchObject({ matched: 'on:withdrawn' });
    expect(keysOf(ended)).toEqual([WATCH_SEED, 'withdrawn']);
    expect(ended.items[1].payload).toEqual({ reason: 'INVALID_PAYLOAD', kind: 'withdrawn' });
  });

  it('bound to a job, leaves another job’s last event to the seed', async () => {
    rig = await startWatchRig();
    job(rig, 'withdrawn', { jobId: 'J1', reason: 'INVALID_PAYLOAD' });
    await new Promise((r) => setTimeout(r, 40));
    const row = parkWatch(rig, { jobId: 'J2', take: { withdrawn: { key: 'withdrawn' } }, until: { on: 'withdrawn' } });
    await opened(rig, row.id);
    await new Promise((r) => setTimeout(r, 40));
    expect(row.status).toBe('pending');
    expect(keysOf(row)).toEqual([WATCH_SEED]);
  });

  it('unbound, leaves the last event heard before it opened to the seed', async () => {
    rig = await startWatchRig();
    job(rig, 'finished', { jobId: 'J1', result: 'ok' });
    await new Promise((r) => setTimeout(r, 40));
    const row = parkWatch(rig, { take: { finished: {} }, until: { on: 'finished' } });
    await opened(rig, row.id);
    await new Promise((r) => setTimeout(r, 40));
    expect(row.status).toBe('pending');
  });

  it('serves several watches on one machine, each with its own items', async () => {
    rig = await startWatchRig();
    const a = parkWatch(rig, { take: { started: {} } });
    const b = parkWatch(rig, { take: { finished: {} } });
    await opened(rig, a.id);
    await opened(rig, b.id);
    job(rig, 'started');
    job(rig, 'finished', { result: 'ok' });
    await until(() => a.items.length === 2 && b.items.length === 2);
    expect(keysOf(a)).toEqual([WATCH_SEED, 'started:U1']);
    expect(keysOf(b)).toEqual([WATCH_SEED, 'finished:U1']);
  });

  it('cancelled, takes nothing more', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, { take: { started: {} } });
    await opened(rig, row.id);
    rig.lt.cancel(row.id);
    job(rig, 'started');
    await new Promise((r) => setTimeout(r, 40));
    expect(keysOf(row)).toEqual([WATCH_SEED]);
  });

  it('resolved by a person from its form, keeps their payload and takes nothing more', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, { take: { started: {} }, until: { on: 'finished' } });
    await opened(rig, row.id);
    rig.lt.personResolves(row.id, { action: 'send-home', reason: 'spaghetti' });
    job(rig, 'started');
    job(rig, 'finished', { result: 'ok' });
    await new Promise((r) => setTimeout(r, 40));
    expect(keysOf(row)).toEqual([WATCH_SEED]);
    expect(row.resolver_payload).toEqual({ action: 'send-home', reason: 'spaghetti' });
    expect(rig.lt.calls.some((c) => c.verb === 'resolve' && c.id === row.id)).toBe(false);
  });

  it('resolves on after, swept by the gateway', async () => {
    rig = await startWatchRig();
    const row = parkWatch(rig, { until: { after: '50ms' } });
    const ended = await rig.lt.ended(row.id, 2_500);
    expect(ended.resolver_payload).toMatchObject({ matched: 'after:50ms', aggregate: {} });
  });
});
