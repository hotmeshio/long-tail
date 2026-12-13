import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { migrate } from '../../../lib/db/migrate';
import { getPool } from '../../../lib/db';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import type { LineDef } from '../../../lib/machines/line';
import { getLine } from '../../../services/machines/registry';
import { syncDeclaredLines } from '../../../services/machines/registry-sync';
import { putMachine } from '../../../services/machines/fleet-machines';
import { fakeLineSurface } from '../../helpers/fake-line-surface';

// Code owns a fleet's rules and the registry its machines: a fleet the registry
// owns takes the facets and unique rules its code declares on every boot, and
// keeps the machines that joined at runtime.

const SITE = `fr-${Date.now().toString(36)}`;
const [press, cut] = DEMO_FLEET.machines;
const seed = (lineId: string, patch: Partial<LineDef> = {}): LineDef => ({ ...DEMO_FLEET, siteId: SITE, lineId, machines: [], ...patch });
const key = (lineId: string) => `${SITE}/${lineId}`;

describe('fleet rules at boot', () => {
  const surface = fakeLineSurface();

  beforeAll(async () => {
    await migrate();
  }, 30_000);

  afterAll(async () => {
    await getPool().query('DELETE FROM lt_machine_lines WHERE site_id = $1', [SITE]);
  });

  it('reach a fleet the registry owns, which keeps its runtime machines', async () => {
    await syncDeclaredLines([seed('printers')], true, { [key('printers')]: false });
    await putMachine(surface, SITE, 'printers', { ...press, line: 'line-01', attributes: { position: 1 } });
    const owner = (await getLine(SITE, 'printers'))!.source;
    await syncDeclaredLines([seed('printers', { facets: ['line', 'position'], unique: [['line', 'position']] })], true, { [key('printers')]: false });
    const stored = await getLine(SITE, 'printers');
    expect(stored!.definition).toMatchObject({ facets: ['line', 'position'], unique: [['line', 'position']] });
    expect(stored!.definition.machines.map((m) => m.machineId)).toEqual(['press-01']);
    expect(stored!.source).toBe(owner);
    const { rows } = await getPool().query('SELECT facets FROM lt_machine_facets WHERE site_id = $1 AND fleet_id = $2', [SITE, 'printers']);
    expect(rows[0].facets).toEqual({ line: 'line-01', position: 1 });
  });

  it('write nothing on a boot that declares the same rules', async () => {
    const before = (await getLine(SITE, 'printers'))!.version;
    await syncDeclaredLines([seed('printers', { facets: ['line', 'position'], unique: [['line', 'position']] })], true, { [key('printers')]: false });
    expect((await getLine(SITE, 'printers'))!.version).toBe(before);
  });

  it('are left out when the stored machines already break them, and boot carries on', async () => {
    await syncDeclaredLines([seed('clash')], true, { [key('clash')]: false });
    await putMachine(surface, SITE, 'clash', { ...press, line: 'line-01', attributes: { position: 1 } });
    await putMachine(surface, SITE, 'clash', { ...cut, line: 'line-01', attributes: { position: 1 } });
    await expect(syncDeclaredLines([seed('clash', { unique: [['line', 'position']] })], true, { [key('clash')]: false })).resolves.toBeDefined();
    expect((await getLine(SITE, 'clash'))!.definition.unique).toBeUndefined();
  });
});
