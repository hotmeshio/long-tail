import { describe, it, expect, afterEach, beforeAll } from 'vitest';

import { getPool } from '../../../lib/db';
import { migrate } from '../../../lib/db/migrate';
import { SessionLock, type SessionLockOptions } from '../../../lib/leadership/session-lock';
import { sleep, until } from '../../../services/machines/testing/wait';

const LOCK_CLASS = 41_998;
let object = Math.floor(Date.now() % 1_000_000);
const CHANNEL = `lt_lock_listen_${Date.now()}`;
const held: SessionLock[] = [];

function lockOn(key: number, opts: SessionLockOptions = {}): SessionLock {
  const lock = new SessionLock(
    { lock: 'SELECT pg_advisory_lock($1::int, $2::int)', unlock: 'SELECT pg_advisory_unlock($1::int, $2::int)', values: [LOCK_CLASS, key] },
    { retryMs: 10, ...opts },
  );
  held.push(lock);
  return lock;
}

const notify = (payload: string) => getPool().query('SELECT pg_notify($1, $2)', [CHANNEL, payload]);

beforeAll(async () => {
  await migrate();
}, 30_000);

afterEach(async () => {
  for (const lock of held.splice(0)) await lock.stop();
});

describe('SessionLock listen', () => {
  it('delivers notifications to the holder only', async () => {
    const key = object++;
    const heard: string[] = [];
    const led: string[] = [];
    void lockOn(key, { listen: { channel: CHANNEL, onNotify: (p) => heard.push(`first:${p}`) } })
      .run(async () => { led.push('first'); }, async () => undefined);
    await until(() => led.length === 1, 5_000);
    void lockOn(key, { listen: { channel: CHANNEL, onNotify: (p) => heard.push(`second:${p}`) } })
      .run(async () => { led.push('second'); }, async () => undefined);
    await notify('wake:feed');
    await until(() => heard.length === 1, 2_000);
    await sleep(50);
    expect(heard).toEqual(['first:wake:feed']);
  });

  it('the next holder hears once the first stops, and the first hears nothing more', async () => {
    const key = object++;
    const heard: string[] = [];
    const led: string[] = [];
    const first = lockOn(key, { listen: { channel: CHANNEL, onNotify: (p) => heard.push(`first:${p}`) } });
    void first.run(async () => { led.push('first'); }, async () => undefined);
    await until(() => led.length === 1, 5_000);
    void lockOn(key, { listen: { channel: CHANNEL, onNotify: (p) => heard.push(`second:${p}`) } })
      .run(async () => { led.push('second'); }, async () => undefined);
    await first.stop();
    await until(() => led.length === 2, 5_000);
    await notify('wake:feed');
    await until(() => heard.length === 1, 2_000);
    await sleep(50);
    expect(heard).toEqual(['second:wake:feed']);
  });

  it('a stopped holder returns its connection with no subscription and no handler', async () => {
    const client = await getPool().connect();
    const release = client.release.bind(client);
    let returned = false;
    client.release = (() => { returned = true; }) as typeof client.release;
    let led = false;
    const lock = lockOn(object++, { connect: async () => client, listen: { channel: CHANNEL, onNotify: () => undefined } });
    void lock.run(async () => { led = true; }, async () => undefined);
    await until(() => led, 5_000);
    const channels = async () => (await client.query('SELECT pg_listening_channels() AS c')).rows.map((r) => r.c);
    expect(await channels()).toEqual([CHANNEL]);
    expect(client.listenerCount('notification')).toBe(1);
    await lock.stop();
    expect(returned).toBe(true);
    expect(client.listenerCount('notification')).toBe(0);
    expect(await channels()).toEqual([]);
    release();
  });

  it('a lock without listen subscribes to nothing', async () => {
    const client = await getPool().connect();
    let led = false;
    const lock = lockOn(object++, { connect: async () => client });
    void lock.run(async () => { led = true; }, async () => undefined);
    await until(() => led, 5_000);
    expect((await client.query('SELECT pg_listening_channels() AS c')).rows).toEqual([]);
    expect(client.listenerCount('notification')).toBe(0);
    await lock.stop();
  });

  it('refuses a channel name Postgres would need quoted', () => {
    expect(() => lockOn(object++, { listen: { channel: 'lt-broker', onNotify: () => undefined } }))
      .toThrow('listen channel "lt-broker" must be lowercase letters, digits and underscores');
    held.pop();
  });
});
