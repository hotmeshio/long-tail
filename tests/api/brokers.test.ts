import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import type { PoolClient } from 'pg';

const grants = vi.hoisted(() => ({
  mayManageRoles: vi.fn(async (_principal: unknown) => false),
  hasRole: vi.fn(async (_userId: string, _role: string) => false),
}));
vi.mock('../../modules/capabilities', async (io) => ({ ...(await io<object>()), mayManageRoles: grants.mayManageRoles }));
vi.mock('../../services/user/roles', async (io) => ({ ...(await io<object>()), hasRole: grants.hasRole }));

import { runBrokerPass, setBrokerPosition, wakeBroker } from '../../api/brokers';
import { getPool } from '../../lib/db';
import { migrate } from '../../lib/db/migrate';
import { startBrokers, stopBrokers } from '../../services/broker';
import { until, sleep } from '../../services/machines/testing/wait';

const MARK = `ab${Date.now()}`;
const NAME = `${MARK}-feed`;
const caller = { userId: 'user-1' };
const clientFor = () => {
  throw new Error('a read-only container builds no client');
};

let listener: PoolClient;
const heard: string[] = [];

beforeAll(async () => {
  await migrate();
  listener = await getPool().connect();
  listener.on('notification', (m) => { if (m.payload?.endsWith(NAME)) heard.push(m.payload); });
  await listener.query('LISTEN lt_broker_signal');
}, 30_000);

beforeEach(async () => {
  grants.mayManageRoles.mockReset().mockResolvedValue(false);
  grants.hasRole.mockReset().mockResolvedValue(false);
  heard.length = 0;
  await startBrokers({ brokers: [{ name: NAME, run: async () => undefined, wakeRoles: ['feed-ops'] }], readonly: true, clientFor });
});

afterEach(() => stopBrokers());

afterAll(async () => {
  await listener.query('UNLISTEN lt_broker_signal');
  listener.release();
  await getPool().query('DELETE FROM lt_broker_positions WHERE name LIKE $1', [`${MARK}-%`]);
});

describe('wakeBroker', () => {
  it('answers 404 for a broker this container does not declare', async () => {
    grants.mayManageRoles.mockResolvedValue(true);
    expect(await wakeBroker({ name: `${MARK}-absent` }, caller)).toMatchObject({ status: 404 });
  });

  it('refuses a caller with no grant', async () => {
    expect(await wakeBroker({ name: NAME }, caller)).toEqual({ status: 403, error: `Forbidden: may not wake broker "${NAME}"` });
    expect(grants.hasRole).toHaveBeenCalledWith('user-1', 'feed-ops');
    await sleep(30);
    expect(heard).toEqual([]);
  });

  it('lets a holder of a wake role, or a role manager, wake it', async () => {
    grants.hasRole.mockResolvedValue(true);
    expect(await wakeBroker({ name: NAME }, caller)).toEqual({ status: 202, data: { name: NAME, asked: true } });
    await until(() => heard.length === 1);
    expect(heard).toEqual([`wake:${NAME}`]);
  });

  it('sends a burst as the first and one trailing signal', async () => {
    grants.mayManageRoles.mockResolvedValue(true);
    for (let i = 0; i < 20; i++) expect((await wakeBroker({ name: NAME }, caller)).status).toBe(202);
    await until(() => heard.length === 2, 1_000);
    await sleep(300);
    expect(heard).toHaveLength(2);
  });
});

describe('setBrokerPosition', () => {
  it('needs role-management access', async () => {
    expect(await setBrokerPosition({ name: NAME, position: 1 }, caller)).toMatchObject({ status: 403 });
  });

  it('replaces the position and signals the holder', async () => {
    grants.mayManageRoles.mockResolvedValue(true);
    expect(await setBrokerPosition({ name: NAME, position: { cursor: 'evt-1' } }, caller))
      .toEqual({ status: 200, data: { name: NAME, position: { cursor: 'evt-1' } } });
    await until(() => heard.includes(`reset:${NAME}`));
    const { rows } = await getPool().query('SELECT position FROM lt_broker_positions WHERE name = $1', [NAME]);
    expect(rows[0].position).toEqual({ cursor: 'evt-1' });
  });

  it('answers 404 for an undeclared broker and 400 for a position over the cap', async () => {
    grants.mayManageRoles.mockResolvedValue(true);
    expect(await setBrokerPosition({ name: `${MARK}-absent`, position: 1 }, caller)).toMatchObject({ status: 404 });
    expect(await setBrokerPosition({ name: NAME, position: 'x'.repeat(9_000) }, caller)).toMatchObject({ status: 400 });
  });
});

describe('runBrokerPass', () => {
  it('needs role-management access, and answers 409 on a container that runs no brokers', async () => {
    expect(await runBrokerPass({ name: NAME }, caller)).toMatchObject({ status: 403 });
    grants.mayManageRoles.mockResolvedValue(true);
    expect(await runBrokerPass({ name: NAME }, caller)).toMatchObject({ status: 409 });
  });
});
