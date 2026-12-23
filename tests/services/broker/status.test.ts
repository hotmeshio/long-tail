import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';

import { getPool } from '../../../lib/db';
import { migrate } from '../../../lib/db/migrate';
import { eventRegistry } from '../../../lib/events';
import { CallbackEventAdapter } from '../../../lib/events/callback';
import {
  BrokerStatusWriter, clearHolderStatus, listBrokerStatus, pruneBrokerStatus, type BrokerSnapshot,
} from '../../../services/broker/status';
import { claimBrokerTerms, saveBrokerPosition } from '../../../services/broker/position';
import { sleep, until } from '../../../services/machines/testing/wait';

const MARK = `st${Date.now()}`;
const name = (n: string) => `${MARK}-${n}`;
const HOLDER = `${MARK}-host:1`;

const snapshot = (over: Partial<BrokerSnapshot> = {}): BrokerSnapshot => ({
  state: 'waiting', roles: ['need'], lastPassAt: new Date(), lastOkAt: new Date(), lastError: null,
  consecutiveFailures: 0, counts: {}, ...over,
});

async function rowOf(n: string) {
  return (await listBrokerStatus()).find((b) => b.name === n);
}

let writer: BrokerStatusWriter | undefined;

beforeAll(async () => {
  await migrate();
}, 30_000);

afterEach(() => {
  writer?.close();
  writer = undefined;
  eventRegistry.clear();
});

afterAll(async () => {
  await getPool().query('DELETE FROM lt_brokers WHERE name LIKE $1', [`${MARK}-%`]);
  await getPool().query('DELETE FROM lt_broker_positions WHERE name LIKE $1', [`${MARK}-%`]);
});

describe('BrokerStatusWriter', () => {
  it('writes a report marked now at once and publishes the broker event', async () => {
    const callbacks = new CallbackEventAdapter();
    eventRegistry.register(callbacks);
    const events: any[] = [];
    callbacks.on('system.broker.>', (e) => { events.push(e); });
    writer = new BrokerStatusWriter(HOLDER, 5_000);
    writer.report(name('a'), snapshot({ state: 'running', counts: { bound: 3 } }), { now: true });
    const row = await waitRow(name('a'));
    expect(row).toMatchObject({ holder: HOLDER, state: 'running', roles: ['need'], counts: { bound: 3 }, consecutive_failures: 0 });
    await until(() => events.length === 1);
    expect(events[0]).toMatchObject({ type: `system.broker.${name('a')}.updated`, data: { name: name('a'), state: 'running' } });
  });

  it('records the fleet a governor governs, and none for a plain broker', async () => {
    writer = new BrokerStatusWriter(HOLDER, 5_000);
    writer.report(name('gov'), snapshot({ governs: { siteId: 'site-1', fleetId: 'printer' } }), { now: true });
    writer.report(name('plain'), snapshot(), { now: true });
    expect((await waitRow(name('gov')))!.governs).toEqual({ siteId: 'site-1', fleetId: 'printer' });
    expect((await waitRow(name('plain')))!.governs).toBeNull();
  });

  it('writes once per gap with the latest snapshot', async () => {
    let writes = 0;
    const callbacks = new CallbackEventAdapter();
    eventRegistry.register(callbacks);
    callbacks.on(`system.broker.${name('b')}.updated`, () => { writes += 1; });
    writer = new BrokerStatusWriter(HOLDER, 120);
    writer.report(name('b'), snapshot({ counts: { n: 0 } }));
    for (let n = 1; n <= 50; n++) writer.report(name('b'), snapshot({ counts: { n } }));
    await sleep(60);
    expect(writes).toBe(1);
    await until(() => writes === 2, 1_000);
    await sleep(200);
    expect(writes).toBe(2);
    expect((await rowOf(name('b')))!.counts).toEqual({ n: 50 });
  });

  it('keeps the earlier pass times when a report carries none', async () => {
    const at = new Date('2026-12-01T10:00:00.000Z');
    writer = new BrokerStatusWriter(HOLDER, 5_000);
    writer.report(name('c'), snapshot({ lastPassAt: at, lastOkAt: at }), { now: true });
    await waitRow(name('c'));
    writer.report(name('c'), snapshot({ state: 'running', lastPassAt: null, lastOkAt: null }), { now: true });
    const row = await waitRow(name('c'), (r) => r.state === 'running');
    expect(row.last_pass_at).toBe(at.toISOString());
    expect(row.last_ok_at).toBe(at.toISOString());
  });

  it('records the failure and trims a long error', async () => {
    writer = new BrokerStatusWriter(HOLDER, 5_000);
    writer.report(name('d'), snapshot({ state: 'backing-off', lastError: 'x'.repeat(5_000), consecutiveFailures: 4 }), { now: true });
    const row = await waitRow(name('d'));
    expect(row).toMatchObject({ state: 'backing-off', consecutive_failures: 4 });
    expect(row.last_error).toHaveLength(2_000);
  });

  it('drops pending reports once closed', async () => {
    writer = new BrokerStatusWriter(HOLDER, 5_000);
    writer.report(name('e'), snapshot(), { now: true });
    await waitRow(name('e'));
    writer.report(name('e'), snapshot({ state: 'backing-off' }));
    writer.close();
    writer.report(name('e'), snapshot({ state: 'backing-off' }), { now: true });
    await sleep(60);
    expect((await rowOf(name('e')))!.state).toBe('waiting');
  });
});

describe('broker status fields', () => {
  it('records why the last pass ran and keeps it when a report carries none', async () => {
    writer = new BrokerStatusWriter(HOLDER, 5_000);
    writer.report(name('w'), snapshot({ wokenBy: 'wake' }), { now: true });
    expect((await waitRow(name('w'))).last_woken_by).toBe('wake');
    writer.report(name('w'), snapshot({ state: 'running', wokenBy: null }), { now: true });
    expect((await waitRow(name('w'), (r) => r.state === 'running')).last_woken_by).toBe('wake');
  });

  it('shows the saved position with the status, and null when none is saved', async () => {
    writer = new BrokerStatusWriter(HOLDER, 5_000);
    writer.report(name('p'), snapshot(), { now: true });
    expect(await waitRow(name('p'))).toMatchObject({ position: null, position_at: null });
    const terms = await claimBrokerTerms([name('p')]);
    await saveBrokerPosition(name('p'), terms.get(name('p'))!.term, { cursor: 'evt-41' }, HOLDER);
    const row = (await rowOf(name('p')))!;
    expect(row.position).toEqual({ cursor: 'evt-41' });
    expect(typeof row.position_at).toBe('string');
  });

  it('close waits for a write already sent', async () => {
    writer = new BrokerStatusWriter(HOLDER, 5_000);
    writer.report(name('z'), snapshot(), { now: true });
    await writer.close();
    expect(await rowOf(name('z'))).toBeDefined();
  });
});

describe('broker status rows', () => {
  it('clears a holder’s rows and leaves another holder’s', async () => {
    const mine = new BrokerStatusWriter(`${HOLDER}-mine`, 5_000);
    const theirs = new BrokerStatusWriter(`${HOLDER}-theirs`, 5_000);
    mine.report(name('f'), snapshot(), { now: true });
    theirs.report(name('g'), snapshot(), { now: true });
    await waitRow(name('f'));
    await waitRow(name('g'));
    await clearHolderStatus(`${HOLDER}-mine`, [name('f')]);
    expect(await rowOf(name('f'))).toBeUndefined();
    expect(await rowOf(name('g'))).toBeDefined();
    mine.close();
    theirs.close();
  });

  it('prunes rows for brokers no longer declared', async () => {
    writer = new BrokerStatusWriter(HOLDER, 5_000);
    writer.report(name('h'), snapshot(), { now: true });
    await waitRow(name('h'));
    const kept = (await listBrokerStatus()).map((b) => b.name).filter((n) => n !== name('h'));
    await pruneBrokerStatus(kept);
    expect(await rowOf(name('h'))).toBeUndefined();
  });

  it('lists rows in name order', async () => {
    const names = (await listBrokerStatus()).map((b) => b.name);
    expect(names).toEqual([...names].sort());
  });
});

async function waitRow(n: string, ready: (row: NonNullable<Awaited<ReturnType<typeof rowOf>>>) => boolean = () => true) {
  for (let i = 0; i < 200; i++) {
    const row = await rowOf(n);
    if (row && ready(row)) return row;
    await sleep(10);
  }
  throw new Error(`no status row for ${n}`);
}
