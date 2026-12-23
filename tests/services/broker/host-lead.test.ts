import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';

import type * as Position from '../../../services/broker/position';

const claim = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('../../../services/broker/position', async (io) => {
  const real = await io<typeof Position>();
  claim.fn.mockImplementation(real.claimBrokerTerms);
  return { ...real, claimBrokerTerms: claim.fn };
});

import { getPool } from '../../../lib/db';
import { migrate } from '../../../lib/db/migrate';
import { loggerRegistry } from '../../../lib/logger';
import { BrokerHost } from '../../../services/broker';
import { resolveBrokers } from '../../../services/broker/config';
import { BROKER_LOG } from '../../../services/broker/constants';
import { sendBrokerSignalNow } from '../../../services/broker/signal';
import { until } from '../../../services/machines/testing/wait';
import type { LTClient } from '../../../sdk';
import type { BrokerContext } from '../../../types/broker';

const MARK = `bl${Date.now()}`;
const hosts: BrokerHost[] = [];
let realClaim: typeof Position.claimBrokerTerms;

function host(name: string, run: (ctx: BrokerContext) => Promise<void>): BrokerHost {
  const brokers = resolveBrokers([{ name, run, every: '10s', minGap: '5ms' }]);
  const created = new BrokerHost(brokers, new Map([[name, {} as LTClient]]), {
    holder: 'a', retryMs: 20, statusGapMs: 20, subscribe: () => () => {},
  });
  hosts.push(created);
  return created;
}

const logged = (spy: { mock: { calls: unknown[][] } }, event: string) => spy.mock.calls.some(([e]) => e === event);

beforeAll(async () => {
  await migrate();
  realClaim = (await vi.importActual<typeof Position>('../../../services/broker/position')).claimBrokerTerms;
}, 30_000);

afterEach(async () => {
  for (const h of hosts.splice(0)) await h.stop();
  vi.restoreAllMocks();
  claim.fn.mockImplementation(realClaim);
});

afterAll(async () => {
  await getPool().query('DELETE FROM lt_brokers WHERE name LIKE $1', [`${MARK}-%`]);
  await getPool().query('DELETE FROM lt_broker_positions WHERE name LIKE $1', [`${MARK}-%`]);
});

describe('BrokerHost lead', () => {
  it('logs a failed term claim, runs no broker that turn, and leads on the next', async () => {
    const error = vi.spyOn(loggerRegistry, 'error');
    claim.fn.mockRejectedValueOnce(new Error('permission denied for table lt_broker_positions'));
    let passes = 0;
    host(`${MARK}-claim`, async () => { passes++; }).start();
    await until(() => logged(error, BROKER_LOG.TERM_CLAIM_FAILED), 2_000);
    expect(error).toHaveBeenCalledWith(BROKER_LOG.TERM_CLAIM_FAILED, {
      holder: 'a', error: 'permission denied for table lt_broker_positions',
    });
    expect(passes).toBe(0);
    await until(() => passes === 1, 2_000);
  });

  it('a reset heard after the claim and before the runners leads again from the reset', async () => {
    const name = `${MARK}-window`;
    const info = vi.spyOn(loggerRegistry, 'info');
    let claimed = false;
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    claim.fn.mockImplementationOnce(async (names: string[]) => {
      const terms = await realClaim(names);
      claimed = true;
      await gate;
      return terms;
    });
    const seen: unknown[] = [];
    host(name, async (ctx) => { seen.push(ctx.position); }).start();
    await until(() => claimed, 2_000);
    const { resetBrokerPosition } = await vi.importActual<typeof Position>('../../../services/broker/position');
    await resetBrokerPosition(name, { cursor: 'reset-in-lead' });
    await sendBrokerSignalNow('reset', name);
    await until(() => logged(info, BROKER_LOG.POSITION_RESET), 2_000);
    release();
    await until(() => seen.length === 1, 3_000);
    expect(seen).toEqual([{ cursor: 'reset-in-lead' }]);
  });
});
