import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { migrate } from '../../../lib/db/migrate';
import { getPool } from '../../../lib/db';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { updateMachine } from '../../../services/machines/fleet-machines';
import { declareApiLine, getLine } from '../../../services/machines/registry';
import type { MachineDef } from '../../../lib/machines/line';
import { fakeLineSurface } from '../../helpers/fake-line-surface';

// Changes to one fleet arrive together and apply in turn: none is lost, the
// unique rule holds across them, and the version counts the changes.

const SITE = `fmc-${Date.now().toString(36)}`;
const MACHINES = 20;
const machines: MachineDef[] = Array.from({ length: MACHINES }, (_, i) => ({
  ...DEMO_FLEET.machines[0], machineId: `p-${i}`, address: `p-${i}`, line: 'line-01', attributes: { position: i + 1 },
}));

describe('concurrent machine changes', () => {
  const surface = fakeLineSurface();

  beforeAll(async () => {
    await migrate();
  }, 30_000);

  afterAll(async () => {
    await getPool().query('DELETE FROM lt_machine_lines WHERE site_id = $1', [SITE]);
  });

  it('keep every attribute each one set', async () => {
    await declareApiLine({ ...DEMO_FLEET, siteId: SITE, lineId: 'keys', machines });
    const results = await Promise.all(machines.map((m, i) => updateMachine(surface, SITE, 'keys', m.machineId, { attributes: { set: { cell: `c-${i}` } } })));
    expect(results.every((r) => r.changed)).toBe(true);
    const stored = await getLine(SITE, 'keys');
    expect(stored!.version).toBe(1 + MACHINES);
    stored!.definition.machines.forEach((m, i) => expect(m.attributes).toEqual({ position: i + 1, cell: `c-${i}` }));
  });

  it('give each position on a line to exactly one machine when they all ask for few', async () => {
    await declareApiLine({ ...DEMO_FLEET, siteId: SITE, lineId: 'race', unique: [['line', 'position']], machines });
    // Every machine moves to line-02 at position 1 to 4: four can win.
    const outcomes = await Promise.allSettled(machines.map((m, i) => updateMachine(surface, SITE, 'race', m.machineId, { line: 'line-02', attributes: { set: { position: (i % 4) + 1 } } })));
    const won = outcomes.filter((o) => o.status === 'fulfilled');
    expect(won).toHaveLength(4);
    outcomes.filter((o) => o.status === 'rejected').forEach((o) => expect(String((o as PromiseRejectedResult).reason)).toMatch(/share line=line-02, position=/));
    const stored = await getLine(SITE, 'race');
    expect(stored!.version).toBe(1 + 4);
    const onLine2 = stored!.definition.machines.filter((m) => m.line === 'line-02').map((m) => m.attributes!.position).sort();
    expect(onLine2).toEqual([1, 2, 3, 4]);
  });
});
