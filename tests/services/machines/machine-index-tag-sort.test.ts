import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { migrate } from '../../../lib/db/migrate';
import { getPool } from '../../../lib/db';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { BadMachineTag, isMachineSort, listDeclaredFacets, listMachines } from '../../../services/machines/machine-index';
import { declareApiLine } from '../../../services/machines/registry';

// The Machines page groups by any tag a fleet stamps on its rows: the index
// orders by that tag's value, machines without it last.

const SITE = `mis-${Date.now().toString(36)}`;
const [press, cut, inspect] = DEMO_FLEET.machines;

describe('the machine index grouped by a tag', () => {
  beforeAll(async () => {
    await migrate();
    await declareApiLine({
      ...DEMO_FLEET, siteId: SITE, lineId: 'cells', facets: ['cell', 'line'],
      machines: [{ ...press, attributes: { cell: 'print' } }, { ...cut, attributes: { cell: 'addon' } }, { ...inspect }],
    });
  }, 30_000);

  afterAll(async () => {
    await getPool().query('DELETE FROM lt_machine_lines WHERE site_id = $1', [SITE]);
  });

  it('orders by the tag value, machines without it last', async () => {
    const { machines } = await listMachines({ site: SITE, sort: 'tag:cell' });
    expect(machines.map((m) => m.tags.cell ?? null)).toEqual(['addon', 'print', null]);
  });

  it('knows a tag sort from a named one, and refuses a bad tag name', async () => {
    expect([isMachineSort('tag:cell'), isMachineSort('fleet'), isMachineSort('tag:bad-name'), isMachineSort('bogus')]).toEqual([true, true, false, false]);
    await expect(listMachines({ sort: 'tag:x;drop' as 'tag:x' })).rejects.toBeInstanceOf(BadMachineTag);
  });

  it('lists the facets enabled fleets declare', async () => {
    expect(await listDeclaredFacets()).toEqual(expect.arrayContaining(['cell', 'line']));
  });
});
