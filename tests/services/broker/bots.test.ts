import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { getPool } from '../../../lib/db';
import { migrate } from '../../../lib/db/migrate';
import { assertBrokerRolesExist, ensureBrokerBots } from '../../../services/broker/bots';
import { resolveBrokers } from '../../../services/broker/config';
import { createRole } from '../../../services/role';
import { getUserRoles } from '../../../services/user/roles';

const MARK = `bb${Date.now()}`;
const NEED = `${MARK}-need`;
const OFFER = `${MARK}-offer`;
const run = async () => undefined;

const brokers = () => resolveBrokers([
  { name: `${MARK}-print`, run, roles: [NEED, OFFER] },
  { name: `${MARK}-idle`, run },
]);

beforeAll(async () => {
  await migrate();
  await createRole(NEED);
  await createRole(OFFER);
}, 30_000);

afterAll(async () => {
  const pool = getPool();
  await pool.query('DELETE FROM lt_users WHERE external_id LIKE $1', [`broker-${MARK}-%`]);
  await pool.query('DELETE FROM lt_roles WHERE role LIKE $1', [`${MARK}-%`]);
});

describe('broker bots', () => {
  it('creates one bot per broker, holding each declared role over all rows', async () => {
    const bots = await ensureBrokerBots(brokers());
    expect([...bots.keys()]).toEqual([`${MARK}-print`, `${MARK}-idle`]);
    const roles = await getUserRoles(bots.get(`${MARK}-print`)!);
    expect(roles.map((r) => r.role).sort()).toEqual([NEED, OFFER]);
    expect(roles.every((r) => r.type === 'member' && r.read_scope === 'all' && r.write_scope === 'all')).toBe(true);
    expect(await getUserRoles(bots.get(`${MARK}-idle`)!)).toEqual([]);
  });

  it('names the bot after the broker and reuses it on the next start', async () => {
    const first = await ensureBrokerBots(brokers());
    const second = await ensureBrokerBots(brokers());
    expect(second).toEqual(first);
    const { rows } = await getPool().query('SELECT external_id FROM lt_users WHERE external_id LIKE $1 ORDER BY 1', [`broker-${MARK}-%`]);
    expect(rows.map((r) => r.external_id)).toEqual([`broker-${MARK}-idle`, `broker-${MARK}-print`]);
  });

  it('settles on one bot when two containers start together', async () => {
    const racing = resolveBrokers([{ name: `${MARK}-race`, run, roles: [NEED] }]);
    const [a, b] = await Promise.all([ensureBrokerBots(racing), ensureBrokerBots(racing)]);
    expect(a.get(`${MARK}-race`)).toBe(b.get(`${MARK}-race`));
    expect(await getUserRoles(a.get(`${MARK}-race`)!)).toHaveLength(1);
  });

  it('throws naming the broker and the role the deployment lacks', async () => {
    const missing = resolveBrokers([{ name: `${MARK}-lost`, run, roles: [NEED, `${MARK}-absent`] }]);
    await expect(assertBrokerRolesExist(missing)).rejects.toThrow(`broker "${MARK}-lost": role "${MARK}-absent" does not exist`);
    await expect(ensureBrokerBots(missing)).rejects.toThrow('does not exist');
    const { rows } = await getPool().query('SELECT 1 FROM lt_users WHERE external_id = $1', [`broker-${MARK}-lost`]);
    expect(rows).toHaveLength(0);
  });
});
