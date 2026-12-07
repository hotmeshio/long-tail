import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { migrate } from '../../../lib/db/migrate';
import { getBotRoles, removeBotRole } from '../../../services/iam';
import { createUser, deleteUser, getUser } from '../../../services/user';
import { ensureFleetAccount } from '../../../services/machines/identities';
import { fleetAccount } from '../../../services/machines/gateway/provision';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';

const LINE = { ...DEMO_FLEET, lineId: `id-${Date.now().toString(36)}` };
let id: string;

const rolesOf = async (userId: string) => (await getBotRoles(userId)).map((r) => r.role).sort();

describe('the fleet account in process', () => {
  beforeAll(async () => {
    await migrate();
    id = await ensureFleetAccount(LINE);
  }, 30_000);

  afterAll(async () => {
    await deleteUser(id);
  });

  it('creates one bot account for the fleet, on every role its machines and gateway work under', async () => {
    expect((await getUser(id))!.external_id).toBe(fleetAccount(LINE).name);
    expect(await rolesOf(id)).toEqual(['line-bond', 'line-exit', 'line-inspect', 'line-operator', 'line-trim']);
  });

  it('reuses the account on the next boot and gives back a role that went missing', async () => {
    await removeBotRole(id, 'line-exit');
    expect(await ensureFleetAccount(LINE)).toBe(id);
    expect(await rolesOf(id)).toContain('line-exit');
  });

  it('gains the role of a station added to the fleet, with the same account', async () => {
    const grown = { ...LINE, machines: [...LINE.machines, { ...LINE.machines[0], machineId: 'press-02', role: 'line-coat' }] };
    expect(await ensureFleetAccount(grown)).toBe(id);
    expect(await rolesOf(id)).toContain('line-coat');
  });

  it('is one account when the fleet is declared many times at once', async () => {
    const line = { ...DEMO_FLEET, lineId: `id-many-${Date.now().toString(36)}` };
    const ids = await Promise.all(Array.from({ length: 8 }, () => ensureFleetAccount(line)));
    try {
      expect(new Set(ids).size).toBe(1);
      expect(await rolesOf(ids[0])).toEqual(['line-bond', 'line-exit', 'line-inspect', 'line-operator', 'line-trim']);
    } finally {
      await deleteUser(ids[0]);
    }
  });

  it('refuses to act as a person whose account carries the fleet\'s name', async () => {
    const line = { ...DEMO_FLEET, lineId: `id-person-${Date.now().toString(36)}` };
    const person = await createUser({ external_id: fleetAccount(line).name, display_name: 'Someone' });
    try {
      await expect(ensureFleetAccount(line)).rejects.toThrow(/person's account/);
      expect(await getBotRoles(person.id)).toEqual([]);
    } finally {
      await deleteUser(person.id);
    }
  });
});
