import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { migrate } from '../../../lib/db/migrate';
import { getPool } from '../../../lib/db';
import { declareApiLine } from '../../../services/machines/registry';
import { BadMachineTag, listMachineTags, listMachines } from '../../../services/machines/machine-index';
import * as escalationService from '../../../services/escalation';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';

// The machine index: every machine in every enabled fleet, with its twin
// state and condition counted from its open escalations.

const SITE = `mi-${Date.now().toString(36)}`;
const [press, cut, inspect] = DEMO_FLEET.machines;

const pending = (type: string, metadata: Record<string, unknown>, subtype?: string) => escalationService.createEscalation({
  type, subtype, role: 'line-bond', envelope: '{}', description: type, metadata: { siteId: SITE, ...metadata },
});

describe('machine index', () => {
  beforeAll(async () => {
    await migrate();
    await declareApiLine({ ...DEMO_FLEET, siteId: SITE, lineId: 'cell', machines: [{ ...press, line: 'line-1', attributes: { model: 'bond-x' } }, { ...cut, line: 'line-1' }, { ...inspect, enabled: false }] });
    await declareApiLine({ ...DEMO_FLEET, siteId: SITE, lineId: 'other', machines: [{ ...press, machineId: 'press-02', line: 'line-2' }] });
    await pending('machine-watch', { fleetId: 'cell', machineId: press.machineId }, 'idling');
    await pending('machine-watch', { fleetId: 'cell', machineId: press.machineId }, 'printing');
    await pending('handoff', { lineId: 'cell', toMachine: press.machineId, orderRef: 'ORD-7', jobId: 'J7', units: [{ unitId: 'U7' }] });
    await pending('line-alarm', { lineId: 'cell', machineId: cut.machineId, alarmId: 'A1' });
    await pending('machine-offline', { lineId: 'cell', machineId: cut.machineId });
    await pending('machine-watch', { fleetId: 'other', machineId: 'press-02' }, 'idling');
    await pending('machine-hold', { lineId: 'other', machineId: 'press-02', reason: 'plate PL-1 waits for the gantry' });
    await pending('machine-service', { fleetId: 'cell', machineId: inspect.machineId, machineState: 'unplated' });
  }, 30_000);

  afterAll(async () => {
    await getPool().query('DELETE FROM lt_machine_lines WHERE site_id = $1', [SITE]);
    await getPool().query("DELETE FROM public.hmsh_escalations WHERE metadata->>'siteId' = $1", [SITE]);
  });

  it('lists every machine by site, line and fleet, attention first within each, with attributes, twin state and condition', async () => {
    const { machines, total } = await listMachines({ site: SITE });
    expect(total).toBe(4);
    expect(machines.map((m) => `${m.fleetId}/${m.machineId}`)).toEqual(['cell/cut-01', 'cell/press-01', 'other/press-02', `cell/${inspect.machineId}`]);
    const [cutRow, pressRow, otherRow, inspectRow] = machines;
    expect(pressRow).toMatchObject({ state: 'printing', job: null, attributes: { model: 'bond-x' }, health: { waiting: 1, watches: 2, attention: false } });
    expect(cutRow).toMatchObject({ state: null, health: { offline: true, alarms: 1, attention: true } });
    expect(inspectRow).toMatchObject({ enabled: false, state: 'unplated', health: { people: 1, attention: true } });
    expect(otherRow).toMatchObject({ state: 'idling', health: { holds: 1, heldFor: 'plate PL-1 waits for the gantry', attention: true } });
    expect(pressRow.health).toMatchObject({ holds: 0, heldFor: null });
  });

  it('carries each machine\'s tags, and filters by any combination of them', async () => {
    const { machines } = await listMachines({ site: SITE });
    expect(machines.find((m) => m.machineId === 'press-01')!.tags).toEqual({ site: SITE, line: 'line-1', process: press.process, model: 'bond-x' });
    const ids = async (tags: Record<string, string>) => (await listMachines({ tags: { site: SITE, ...tags } })).machines.map((m) => m.machineId).sort();
    expect(await ids({ line: 'line-1' })).toEqual(['cut-01', 'press-01']);
    expect(await ids({ fleet: 'other' })).toEqual(['press-02']);
    expect(await ids({ process: press.process, line: 'line-2' })).toEqual(['press-02']);
    expect(await ids({ model: 'bond-x' })).toEqual(['press-01']);
    expect((await listMachines({ tags: { site: SITE, line: 'line-1' } })).counts.total).toBe(2);
    await expect(listMachines({ tags: { "model'; --": 'x' } })).rejects.toBeInstanceOf(BadMachineTag);
  });

  it('orders fleets by their stage along the line, then by id', async () => {
    const staged = `${SITE}-staged`;
    await declareApiLine({ ...DEMO_FLEET, siteId: staged, lineId: 'zeta', stage: 1, machines: [press] });
    await declareApiLine({ ...DEMO_FLEET, siteId: staged, lineId: 'alpha', stage: 2, machines: [cut] });
    await declareApiLine({ ...DEMO_FLEET, siteId: staged, lineId: 'beta', machines: [inspect] });
    expect((await listMachines({ site: staged })).machines.map((m) => m.fleetId)).toEqual(['zeta', 'alpha', 'beta']);
    await getPool().query('DELETE FROM lt_machine_lines WHERE site_id = $1', [staged]);
  });

  it('lists every tag the machines carry, each with its values', async () => {
    const tags = await listMachineTags();
    expect(tags.site).toContain(SITE);
    expect(tags.fleet).toEqual(expect.arrayContaining(['cell', 'other']));
    expect(tags.line).toEqual(expect.arrayContaining(['line-1', 'line-2']));
    expect(tags.model).toContain('bond-x');
  });

  it('counts machines by state across every filter but state', async () => {
    const { counts } = await listMachines({ site: SITE, state: 'idling' });
    expect(counts).toMatchObject({ total: 4, states: { printing: 1, idling: 1, unplated: 1, none: 1 }, offline: 1, alarms: 1, attention: 3, disabled: 1 });
  });

  it('filters by state, fleet, process, attention and search, and sorts attention first', async () => {
    expect((await listMachines({ site: SITE, state: 'idling' })).machines.map((m) => m.machineId)).toEqual(['press-02']);
    expect((await listMachines({ site: SITE, state: 'none' })).total).toBe(1);
    expect((await listMachines({ site: SITE, fleet: 'other' })).total).toBe(1);
    expect((await listMachines({ site: SITE, process: cut.process })).machines.map((m) => m.machineId)).toEqual(['cut-01']);
    expect((await listMachines({ site: SITE, attention: true })).machines.map((m) => m.machineId)).toEqual(['cut-01', 'press-02', inspect.machineId]);
    expect((await listMachines({ site: SITE, q: 'BOND-X' })).machines.map((m) => m.machineId)).toEqual(['press-01']);
    expect((await listMachines({ q: SITE })).total).toBe((await listMachines({ site: SITE })).total);
    expect((await listMachines({ site: SITE, sort: 'attention' })).machines[0].machineId).toBe('cut-01');
  });

  it('pages', async () => {
    const page = await listMachines({ site: SITE, limit: 2, offset: 2 });
    expect(page).toMatchObject({ total: 4, limit: 2, offset: 2 });
    expect(page.machines.map((m) => m.machineId)).toEqual(['press-02', inspect.machineId]);
  });
});
