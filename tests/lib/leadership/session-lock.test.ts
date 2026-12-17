import { describe, it, expect, afterEach, beforeAll } from 'vitest';

import { getPool } from '../../../lib/db';
import { migrate } from '../../../lib/db/migrate';
import { SessionLock } from '../../../lib/leadership/session-lock';
import { sleep, until } from '../../../services/machines/testing/wait';

const LOCK_CLASS = 41_999;
let object = Math.floor(Date.now() % 1_000_000);
const held: SessionLock[] = [];

function lockOn(key: number, opts: ConstructorParameters<typeof SessionLock>[1] = {}): SessionLock {
  const lock = new SessionLock(
    { lock: 'SELECT pg_advisory_lock($1::int, $2::int)', unlock: 'SELECT pg_advisory_unlock($1::int, $2::int)', values: [LOCK_CLASS, key] },
    { retryMs: 10, ...opts },
  );
  held.push(lock);
  return lock;
}

beforeAll(async () => {
  await migrate();
}, 30_000);

afterEach(async () => {
  for (const lock of held.splice(0)) await lock.stop();
});

describe('SessionLock', () => {
  it('lets one contender lead and hands over when it stops', async () => {
    const key = object++;
    const log: string[] = [];
    const first = lockOn(key);
    void first.run(async () => { log.push('first'); }, async () => undefined);
    await until(() => log.length === 1, 5_000);
    void lockOn(key).run(async () => { log.push('second'); }, async () => undefined);
    await sleep(200);
    expect(log).toEqual(['first']);
    await first.stop();
    await until(() => log.length === 2, 5_000);
    expect(log).toEqual(['first', 'second']);
  });

  it('a contender still waiting stops at once', async () => {
    const key = object++;
    const log: string[] = [];
    void lockOn(key).run(async () => { log.push('leader'); }, async () => undefined);
    await until(() => log.length === 1, 5_000);
    const waiting = lockOn(key);
    const run = waiting.run(async () => { log.push('waiting'); }, async () => undefined);
    await sleep(100);
    const started = performance.now();
    await waiting.stop();
    await run;
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(log).toEqual(['leader']);
  });

  it('runs lost and contends again when the turn is relinquished', async () => {
    const lost: string[] = [];
    const log: string[] = [];
    const lock = lockOn(object++);
    void lock.run(async () => { log.push('leading'); }, async (err) => { lost.push(err.message); });
    await until(() => log.length === 1, 5_000);
    lock.relinquish('pass is stuck');
    await until(() => log.length === 2, 5_000);
    expect(lost).toEqual(['pass is stuck']);
  });

  it('relinquish from a contender that does not lead changes nothing', async () => {
    const key = object++;
    const lost: string[] = [];
    void lockOn(key).run(async () => undefined, async () => undefined);
    await sleep(100);
    const waiting = lockOn(key);
    void waiting.run(async () => undefined, async (err) => { lost.push(err.message); });
    await sleep(100);
    waiting.relinquish('ignored');
    await sleep(50);
    expect(lost).toEqual([]);
  });

  it('contends again when the connection is refused', async () => {
    let refusals = 2;
    const lost: string[] = [];
    const log: string[] = [];
    const lock = lockOn(object++, {
      connect: async () => {
        if (refusals-- > 0) throw new Error('not yet accepting connections');
        return getPool().connect();
      },
    });
    void lock.run(async () => { log.push('leading'); }, async (err) => { lost.push(err.message); });
    await until(() => log.length === 1, 5_000);
    expect(lost).toEqual(['not yet accepting connections', 'not yet accepting connections']);
  });

  it('treats a failed lead as a lost turn', async () => {
    let attempts = 0;
    const lost: string[] = [];
    const lock = lockOn(object++);
    void lock.run(async () => {
      if (attempts++ === 0) throw new Error('lead failed');
    }, async (err) => { lost.push(err.message); });
    await until(() => attempts === 2, 5_000);
    expect(lost).toEqual(['lead failed']);
  });

  /** A pooled connection whose pings, once leading, never answer or fail, as when its cable is cut or the server goes. */
  function silencedOnce(ping: () => Promise<unknown>) {
    let first = true;
    return async () => {
      const client = await getPool().connect();
      if (!first) return client;
      first = false;
      const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
      (client as unknown as { query: (...args: unknown[]) => Promise<unknown> }).query = (sql, ...rest) => (sql === 'SELECT 1' ? ping() : query(sql, ...rest));
      return client;
    };
  }

  it('stands down when its connection stops answering, and leads again on a new one', async () => {
    const lost: string[] = [];
    let leads = 0;
    const lock = lockOn(object++, { pingMs: 20, pingTimeoutMs: 50, connect: silencedOnce(() => new Promise(() => undefined)) });
    void lock.run(async () => { leads++; }, async (err) => { lost.push(err.message); });
    await until(() => leads === 2, 5_000);
    expect(lost).toEqual(["the lock's connection did not answer within 50ms"]);
  });

  it('stands down when a ping fails', async () => {
    const lost: string[] = [];
    let leads = 0;
    const lock = lockOn(object++, { pingMs: 20, connect: silencedOnce(async () => { throw new Error('Connection terminated unexpectedly'); }) });
    void lock.run(async () => { leads++; }, async (err) => { lost.push(err.message); });
    await until(() => leads === 2, 5_000);
    expect(lost).toEqual(['Connection terminated unexpectedly']);
  });

  it('keeps leading while its pings answer', async () => {
    const lost: string[] = [];
    let leads = 0;
    void lockOn(object++, { pingMs: 10 }).run(async () => { leads++; }, async (err) => { lost.push(err.message); });
    await until(() => leads === 1, 5_000);
    await sleep(150);
    expect({ leads, lost }).toEqual({ leads: 1, lost: [] });
  });

  it('stop during the retry pause ends the run', async () => {
    const lock = lockOn(object++, { retryMs: 60_000, connect: async () => { throw new Error('refused'); } });
    const run = lock.run(async () => undefined, async () => undefined);
    await sleep(50);
    await lock.stop();
    await run;
  });
});
