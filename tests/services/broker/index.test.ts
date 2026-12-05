import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';

import { getPool } from '../../../lib/db';
import { migrate } from '../../../lib/db/migrate';
import { BrokerHost, listBrokers, startBrokers, stopBrokers } from '../../../services/broker';
import { resolveBrokers } from '../../../services/broker/config';
import { sleep, until } from '../../../services/machines/testing/wait';
import type { LTClient } from '../../../sdk';
import type { BrokerContext, LTBrokerConfig } from '../../../types/broker';

const MARK = `bh${Date.now()}`;
const NAME = `${MARK}-print`;
const hosts: BrokerHost[] = [];

function host(holder: string, run: (ctx: BrokerContext) => Promise<void>, config: Partial<LTBrokerConfig> = {}): BrokerHost {
  const brokers = resolveBrokers([{ name: NAME, run, every: '10s', minGap: '5ms', ...config }]);
  const created = new BrokerHost(brokers, new Map([[NAME, { holder } as unknown as LTClient]]), {
    holder, retryMs: 20, statusGapMs: 20, subscribe: () => () => {},
  });
  hosts.push(created);
  return created;
}

const mine = async () => (await listBrokers()).find((b) => b.name === NAME);

beforeAll(async () => {
  await migrate();
}, 30_000);

afterEach(async () => {
  for (const h of hosts.splice(0)) await h.stop();
  await stopBrokers();
});

afterAll(async () => {
  await getPool().query('DELETE FROM lt_brokers WHERE name LIKE $1', [`${MARK}-%`]);
  await getPool().query('DELETE FROM lt_users WHERE external_id LIKE $1', [`broker-${MARK}-%`]);
});

describe('BrokerHost', () => {
  it('runs the brokers on one container while the other waits, then hands over', async () => {
    const ran: string[] = [];
    const a = host('a', async () => { ran.push('a'); });
    const b = host('b', async () => { ran.push('b'); });
    a.start();
    await until(() => ran.length === 1);
    b.start();
    await sleep(120);
    expect(ran).toEqual(['a']);
    await until(async () => (await mine())?.holder === 'a');

    await a.stop();
    await until(() => ran.includes('b'), 2_000);
    await until(async () => (await mine())?.holder === 'b', 2_000);
  });

  it('hands each broker the client bound to its bot', async () => {
    let seen: unknown;
    const a = host('a', async (ctx) => { seen = ctx.lt; });
    a.start();
    await until(() => seen !== undefined);
    expect(seen).toEqual({ holder: 'a' });
  });

  it('takes its status rows with it on a clean stop', async () => {
    const a = host('a', async () => {});
    a.start();
    await until(async () => (await mine()) !== undefined);
    await a.stop();
    expect(await mine()).toBeUndefined();
  });

  it('gives the lock up when a pass is stuck, and stop still returns', async () => {
    const ran: string[] = [];
    const a = host('a', () => new Promise<void>(() => { ran.push('a'); }), { timeout: '30ms' });
    const b = host('b', async () => { ran.push('b'); });
    a.start();
    await until(() => ran.length === 1);
    b.start();
    await until(() => ran.includes('b'), 3_000);
    const started = performance.now();
    await a.stop();
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(ran.filter((r) => r === 'a')).toHaveLength(1);
  });
});

describe('startBrokers', () => {
  const clientFor = (botId: string) => ({ botId }) as unknown as LTClient;

  it('starts nothing when no broker is declared or the container only reads', async () => {
    expect(await startBrokers({ clientFor })).toBeNull();
    expect(await startBrokers({ brokers: [], clientFor })).toBeNull();
    expect(await startBrokers({ brokers: [{ name: NAME, run: async () => {} }], readonly: true, clientFor })).toBeNull();
    const { rows } = await getPool().query('SELECT 1 FROM lt_users WHERE external_id = $1', [`broker-${NAME}`]);
    expect(rows).toHaveLength(0);
  });

  it('throws at start on a malformed broker or a role the deployment lacks', async () => {
    await expect(startBrokers({ brokers: [{ name: NAME, run: async () => {}, every: 'soon' }], clientFor })).rejects.toThrow('every must be a positive duration');
    await expect(startBrokers({ brokers: [{ name: NAME, run: async () => {}, roles: [`${MARK}-absent`] }], clientFor })).rejects.toThrow('does not exist');
    expect(await startBrokers({ clientFor })).toBeNull();
  });

  it('runs a declared broker as its bot and refuses a second start', async () => {
    let lt: any;
    const started = await startBrokers({
      brokers: [{ name: NAME, run: async (ctx) => { lt = ctx.lt; } }], clientFor, retryMs: 20, statusGapMs: 20,
    });
    expect(started).toBeInstanceOf(BrokerHost);
    await until(() => lt !== undefined, 3_000);
    const { rows } = await getPool().query('SELECT id FROM lt_users WHERE external_id = $1', [`broker-${NAME}`]);
    expect(lt).toEqual({ botId: rows[0].id });
    await expect(startBrokers({ brokers: [{ name: NAME, run: async () => {} }], clientFor })).rejects.toThrow('already started');
    await stopBrokers();
    expect(await mine()).toBeUndefined();
  });
});
