import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { migrate } from '../../../lib/db/migrate';
import { getPool } from '../../../lib/db';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import {
  NoSuchFleet, NoSuchMachine, machineOf, putMachine, removeMachine, updateMachine,
} from '../../../services/machines/fleet-machines';
import { BadMachineChange } from '../../../services/machines/machine-change';
import { LineVersionConflict, declareApiLine, getLine } from '../../../services/machines/registry';
import type { LineDef } from '../../../lib/machines/line';
import { fakeLineSurface } from '../../helpers/fake-line-surface';

// One machine at a time, under the fleet's row lock: read it, change its facts,
// add, replace or remove it. A change that alters nothing writes nothing.

const SITE = `fm-${Date.now().toString(36)}`;
const [press, cut] = DEMO_FLEET.machines;
const fleet = (lineId: string, patch: Partial<LineDef> = {}): LineDef => ({
  ...DEMO_FLEET, siteId: SITE, lineId,
  machines: [{ ...press, line: 'line-01', attributes: { position: 1, filament: 'PLA' } }, { ...cut, line: 'line-01', attributes: { position: 2 } }],
  ...patch,
});

describe('one machine in a fleet', () => {
  const surface = fakeLineSurface();

  beforeAll(async () => {
    await migrate();
  }, 30_000);

  afterAll(async () => {
    await getPool().query('DELETE FROM lt_machine_lines WHERE site_id = $1', [SITE]);
  });

  it('reads back as the registry holds it, with its tags and the fleet version', async () => {
    await declareApiLine(fleet('read'));
    const record = await machineOf(SITE, 'read', 'press-01');
    expect(record).toMatchObject({ siteId: SITE, fleetId: 'read', version: 1, tags: { site: SITE, line: 'line-01', position: '1', filament: 'PLA' } });
    expect(record!.machine.attributes).toEqual({ position: 1, filament: 'PLA' });
    expect(await machineOf(SITE, 'read', 'nope')).toBeNull();
  });

  it('moves to another line with new attributes, one version on, and the fleet runs on it', async () => {
    await declareApiLine(fleet('move'));
    const out = await updateMachine(surface, SITE, 'move', 'press-01', { line: 'line-02', attributes: { set: { position: 4, cell: 'addon' }, remove: ['filament'] } });
    expect(out.changed).toBe(true);
    expect(out.line.version).toBe(2);
    expect(out.machine).toMatchObject({ line: 'line-02', attributes: { position: 4, cell: 'addon' } });
    expect((await getLine(SITE, 'move'))!.definition.machines[1]).toEqual(fleet('move').machines[1]);
    expect(surface.declared.at(-1)!.machines[0].line).toBe('line-02');
  });

  it('writes nothing for a change that alters nothing', async () => {
    await declareApiLine(fleet('same'));
    const out = await updateMachine(surface, SITE, 'same', 'press-01', { line: 'line-01', attributes: { set: { position: 1 } } });
    expect(out.changed).toBe(false);
    expect((await getLine(SITE, 'same'))!.version).toBe(1);
  });

  it('refuses a missing fleet or machine, a bad change, and a stale version', async () => {
    await declareApiLine(fleet('refuse'));
    await expect(updateMachine(surface, SITE, 'none', 'press-01', { line: 'x' })).rejects.toBeInstanceOf(NoSuchFleet);
    await expect(updateMachine(surface, SITE, 'refuse', 'nope', { line: 'x' })).rejects.toBeInstanceOf(NoSuchMachine);
    await expect(updateMachine(surface, SITE, 'refuse', 'press-01', { address: 'x' } as never)).rejects.toBeInstanceOf(BadMachineChange);
    await updateMachine(surface, SITE, 'refuse', 'press-01', { description: 'v2' });
    await expect(updateMachine(surface, SITE, 'refuse', 'press-01', { description: 'v3' }, 1)).rejects.toBeInstanceOf(LineVersionConflict);
  });

  it('holds the fleet\'s unique rule: a taken position is refused and nothing is written', async () => {
    await declareApiLine(fleet('unique', { unique: [['line', 'position']] }));
    await expect(updateMachine(surface, SITE, 'unique', 'cut-01', { attributes: { set: { position: 1 } } })).rejects.toThrow(/share line=line-01, position=1/);
    expect((await getLine(SITE, 'unique'))!.version).toBe(1);
    const moved = await updateMachine(surface, SITE, 'unique', 'cut-01', { line: 'line-02', attributes: { set: { position: 1 } } });
    expect(moved.changed).toBe(true);
  });

  it('adds, replaces and removes a whole machine under the same lock', async () => {
    await declareApiLine(fleet('whole'));
    const added = await putMachine(surface, SITE, 'whole', { ...press, machineId: 'press-09', address: 'press-09' });
    expect(added.definition.machines.map((m) => m.machineId)).toEqual(['press-01', 'cut-01', 'press-09']);
    expect((await putMachine(surface, SITE, 'whole', { ...press, machineId: 'press-09', address: 'press-09' })).version).toBe(added.version);
    const removed = await removeMachine(surface, SITE, 'whole', 'press-09');
    expect(removed!.definition.machines.map((m) => m.machineId)).toEqual(['press-01', 'cut-01']);
    expect(await removeMachine(surface, SITE, 'whole', 'press-09')).toBeNull();
  });
});
