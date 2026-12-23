import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';

import { getPool } from '../../../lib/db';
import { migrate } from '../../../lib/db/migrate';
import { BrokerHost, runBrokerPass, startBrokers, stopBrokers } from '../../../services/broker';
import { resolveBrokers } from '../../../services/broker/config';
import { resetBrokerPosition } from '../../../services/broker/position';
import { clearBrokerSignals, sendBrokerSignal } from '../../../services/broker/signal';
import { until } from '../../../services/machines/testing/wait';
import type { LTClient } from '../../../sdk';
import type { BrokerContext, BrokerPass, LTBrokerConfig } from '../../../types/broker';

const MARK = `bs${Date.now()}`;
const NAME = `${MARK}-feed`;
const hosts: BrokerHost[] = [];

interface Seen { holder: string; wokenBy: string; position: unknown }

function host(holder: string, run: (ctx: BrokerContext) => Promise<BrokerPass | void>, config: Partial<LTBrokerConfig> = {}): BrokerHost {
  const brokers = resolveBrokers([{ name: NAME, run, every: '10s', minGap: '5ms', ...config }]);
  const created = new BrokerHost(brokers, new Map([[NAME, {} as LTClient]]), {
    holder, retryMs: 20, statusGapMs: 20, subscribe: () => () => {},
  });
  hosts.push(created);
  return created;
}

/** A pass that records what it saw and saves what `next` gives it. */
function recorder(holder: string, seen: Seen[], next?: (ctx: BrokerContext) => unknown) {
  return async (ctx: BrokerContext): Promise<BrokerPass> => {
    seen.push({ holder, wokenBy: ctx.wokenBy, position: ctx.position });
    if (next) await ctx.savePosition(next(ctx));
    return { counts: { passes: seen.length } };
  };
}

async function savedPosition() {
  const { rows } = await getPool().query('SELECT position FROM lt_broker_positions WHERE name = $1', [NAME]);
  return rows[0]?.position;
}

beforeAll(async () => {
  await migrate();
}, 30_000);

afterEach(async () => {
  for (const h of hosts.splice(0)) await h.stop();
  await stopBrokers();
  clearBrokerSignals();
});

afterAll(async () => {
  await getPool().query('DELETE FROM lt_brokers WHERE name LIKE $1', [`${MARK}-%`]);
  await getPool().query('DELETE FROM lt_broker_positions WHERE name LIKE $1', [`${MARK}-%`]);
  await getPool().query('DELETE FROM lt_users WHERE external_id LIKE $1', [`broker-${MARK}-%`]);
});

describe('BrokerHost signals and positions', () => {
  it('a wake sent from any container reaches the holder', async () => {
    const seen: Seen[] = [];
    host('a', recorder('a', seen)).start();
    host('b', recorder('b', seen)).start();
    await until(() => seen.length === 1);
    await sendBrokerSignal('wake', NAME, 0);
    await until(() => seen.length === 2, 2_000);
    expect(seen.map((s) => `${s.holder}:${s.wokenBy}`)).toEqual(['a:start', 'a:wake']);
  });

  it('the next holder starts from the position the last one saved', async () => {
    const seen: Seen[] = [];
    const a = host('a', recorder('a', seen, () => ({ cursor: 'evt-3' })));
    a.start();
    await until(() => seen.length === 1);
    host('b', recorder('b', seen)).start();
    await a.stop();
    await until(() => seen.some((s) => s.holder === 'b'), 3_000);
    expect(seen.find((s) => s.holder === 'b')!.position).toEqual({ cursor: 'evt-3' });
  });

  it('a reset makes the holder lead again from the new position', async () => {
    const seen: Seen[] = [];
    host('a', recorder('a', seen)).start();
    await until(() => seen.length === 1);
    await resetBrokerPosition(NAME, { cursor: 'from-ops' });
    await sendBrokerSignal('reset', NAME, 0);
    await until(() => seen.length === 2, 3_000);
    expect(seen[1]).toEqual({ holder: 'a', wokenBy: 'start', position: { cursor: 'from-ops' } });
  });

  it('a save after a reset it never heard of deposes the holder, which leads again from the reset', async () => {
    const seen: Seen[] = [];
    const a = host('a', recorder('a', seen, () => ({ cursor: 'mine' })), { minGap: '5ms' });
    a.start();
    await until(async () => (await savedPosition())?.cursor === 'mine');
    await resetBrokerPosition(NAME, { cursor: 'reset-unheard' });
    await sendBrokerSignal('wake', NAME, 0);
    await until(() => seen.some((s) => s.wokenBy === 'start' && (s.position as any)?.cursor === 'reset-unheard'), 3_000);
    expect(seen.map((s) => s.wokenBy).slice(0, 3)).toEqual(['start', 'wake', 'start']);
  });

  it('runs one pass on demand on the holder and refuses on a standby', async () => {
    const seen: Seen[] = [];
    const a = host('a', recorder('a', seen));
    const b = host('b', recorder('b', seen));
    a.start();
    await until(() => seen.length === 1);
    b.start();
    expect(await a.runPass(NAME, 2_000)).toMatchObject({ name: NAME, ok: true, wokenBy: 'wake', counts: { passes: 2 } });
    await expect(b.runPass(NAME, 100)).rejects.toMatchObject({ status: 409 });
  });

  it('a demand that outlasts its deadline is refused and forgotten', async () => {
    let release = () => {};
    let passes = 0;
    const a = host('a', async () => {
      if (++passes === 2) await new Promise<void>((resolve) => { release = resolve; });
    }, { timeout: '5s' });
    a.start();
    await until(() => passes === 1);
    await expect(a.runPass(NAME, 80)).rejects.toMatchObject({ status: 504 });
    release();
  });
});

describe('startBrokers declarations', () => {
  const clientFor = (botId: string) => ({ botId }) as unknown as LTClient;

  it('a read-only container still validates what it declares', async () => {
    await expect(startBrokers({ brokers: [{ name: NAME, run: async () => {}, rest: 'later' }], readonly: true, clientFor }))
      .rejects.toThrow('rest must be a positive duration');
  });

  it('runPass answers 404 for an undeclared broker and 409 on a read-only container', async () => {
    await expect(runBrokerPass(`${MARK}-absent`)).rejects.toMatchObject({ status: 404 });
    expect(await startBrokers({ brokers: [{ name: NAME, run: async () => {} }], readonly: true, clientFor })).toBeNull();
    await expect(runBrokerPass(NAME)).rejects.toMatchObject({ status: 409 });
  });
});
