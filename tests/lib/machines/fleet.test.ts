import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { loadFleet, loadFleets, resolveFleets } from '../../../lib/machines/fleet';
import { clientIds, controllerId, exitRole, fleetLine, identOf, loadLine, servedLine, validateLine } from '../../../lib/machines/line';
import { bridgeId } from '../../../lib/machines/site/site-conf';
import { genericCodec } from '../../../lib/machines/protocol/codec';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import type { FleetDef } from '../../../types/machines';

const EXAMPLE = join(__dirname, '../../../examples/workflows/machine-line');
const NORTH = join(EXAMPLE, 'factory-fleet.json');
const SOUTH = join(EXAMPLE, 'factory-fleet-south.json');

const codec = genericCodec({ root: 'line/v1' });
const printers: FleetDef = { siteId: 'shop', fleetId: 'printers', codec, machines: DEMO_FLEET.machines };

describe('fleetLine', () => {
  it('models a fleet by its id, without its codec', () => {
    const line = fleetLine(printers);
    expect(line).toMatchObject({ siteId: 'shop', lineId: 'printers', machines: DEMO_FLEET.machines });
    expect(line).not.toHaveProperty('fleetId');
    expect(line).not.toHaveProperty('codec');
  });

  it('returns a line unchanged', () => {
    expect(fleetLine(DEMO_FLEET)).toBe(DEMO_FLEET);
  });

  it('names a fleet\'s controller, bridge and machine clients as its line', () => {
    const line = fleetLine(printers);
    expect(controllerId(printers)).toBe(controllerId(line));
    expect(bridgeId(printers)).toBe('shop-printers-bridge');
    expect(clientIds(printers)).toEqual(clientIds(line));
    expect(exitRole(printers)).toBe(exitRole(line));
  });

  it('gives identOf the same ident for a fleet as for its line', () => {
    const id = DEMO_FLEET.machines[0].machineId;
    expect(identOf(printers, id)).toEqual(identOf(fleetLine(printers), id));
  });
});

describe('loadFleet', () => {
  it('reads a fleet file by its fleetId', () => {
    expect(loadFleet(NORTH)).toMatchObject({ siteId: 'site-1', fleetId: 'line-1' });
    expect(loadFleet(NORTH)).not.toHaveProperty('lineId');
  });

  it('reads a file that names lineId as the same fleet', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-'));
    const path = join(dir, 'legacy.json');
    const { fleetId, ...rest } = loadFleet(NORTH);
    writeFileSync(path, JSON.stringify({ ...rest, lineId: fleetId }));
    expect(loadFleet(path)).toEqual(loadFleet(NORTH));
    expect(loadLine(path)).toEqual(loadLine(NORTH));
  });

  it('loads several fleets, each once per site', () => {
    expect(loadFleets(`${NORTH}, ${SOUTH}`).map((f) => `${f.siteId}/${f.fleetId}`)).toEqual(['site-1/line-1', 'site-2/line-1']);
    expect(() => loadFleets(`${NORTH},${NORTH}`)).toThrow(/declared twice/);
    expect(() => loadFleets(' , ')).toThrow(/no fleet definition/);
  });
});

describe('resolveFleets', () => {
  it('runs a gateway per fleet, with the fleet codec keyed by site and id', () => {
    const resolved = resolveFleets({ fleets: [printers], declareRoles: false });
    expect(resolved.lines).toEqual([fleetLine(printers)]);
    expect(resolved.codecs).toEqual({ 'shop/printers': codec });
    expect(resolved).toMatchObject({ declareRoles: false });
    expect(resolved).not.toHaveProperty('fleets');
  });

  it('collects the owner each fleet names, and keeps reset off the definition', () => {
    const resolved = resolveFleets({ fleets: [{ ...printers, reset: false }, { ...printers, fleetId: 'kilns', reset: true }, { ...printers, fleetId: 'plain' }] });
    expect(resolved.resets).toEqual({ 'shop/printers': false, 'shop/kilns': true });
    expect(resolved.lines[0]).not.toHaveProperty('reset');
  });

  it('leaves a fleet without a codec to the default codec', () => {
    const { codec: _codec, ...plain } = printers;
    const resolved = resolveFleets({ fleets: [plain], codec });
    expect(resolved.codecs).toBeUndefined();
    expect(resolved.codec).toBe(codec);
  });

  it('runs fleets and lines together', () => {
    const resolved = resolveFleets({ fleets: [printers], lines: [DEMO_FLEET] });
    expect(resolved.lines.map((l) => `${l.siteId}/${l.lineId}`)).toEqual(['shop/printers', `${DEMO_FLEET.siteId}/${DEMO_FLEET.lineId}`]);
  });

  it('keeps codecs named by site and id beside fleet codecs', () => {
    const other = genericCodec({ root: 'other/v1' });
    expect(resolveFleets({ fleets: [printers], codecs: { 'site-9/x': other } }).codecs).toEqual({ 'site-9/x': other, 'shop/printers': codec });
  });

  it('refuses a fleet declared twice', () => {
    const same = { ...DEMO_FLEET, siteId: 'shop', lineId: 'printers' };
    expect(() => resolveFleets({ fleets: [printers], lines: [same] })).toThrow(/shop\/printers is declared twice/);
    expect(() => resolveFleets({ fleets: [printers, printers] })).toThrow(/declared twice/);
  });

  it('resolves an empty configuration to no gateways', () => {
    expect(resolveFleets({})).toEqual({ lines: [], resets: {}, governors: [], provisions: {} });
  });
});

describe('machines in service', () => {
  it('serves only enabled machines, the fleet unchanged when all are', () => {
    expect(servedLine(DEMO_FLEET)).toBe(DEMO_FLEET);
    const off = { ...DEMO_FLEET, machines: DEMO_FLEET.machines.map((m, i) => (i === 0 ? { ...m, enabled: false } : m)) };
    expect(servedLine(off)!.machines.map((m) => m.machineId)).toEqual(DEMO_FLEET.machines.slice(1).map((m) => m.machineId));
    expect(servedLine({ ...DEMO_FLEET, machines: DEMO_FLEET.machines.map((m) => ({ ...m, enabled: false })) })).toBeNull();
  });

  it('accepts scalar attributes and refuses anything else', () => {
    const withAttrs = (attributes: unknown) => ({ ...DEMO_FLEET, machines: [{ ...DEMO_FLEET.machines[0], attributes }] }) as any;
    expect(() => validateLine(withAttrs({ model: 'x', bay: 2, heated: false }))).not.toThrow();
    expect(() => validateLine(withAttrs({ nested: { a: 1 } }))).toThrow(/attributes/);
    expect(() => validateLine(withAttrs(['a']))).toThrow(/attributes/);
    expect(() => validateLine({ ...DEMO_FLEET, machines: [{ ...DEMO_FLEET.machines[0], enabled: 'no' }] } as any)).toThrow(/enabled/);
  });
});

describe('fleet governors, lines and stage', () => {
  const run = async () => undefined;

  it('binds each governor to its fleet and keeps governors out of the stored fleet', () => {
    const governed: FleetDef = { ...printers, stage: 1, governors: [{ name: 'printing', run, roles: ['printing'] }] };
    const resolved = resolveFleets({ fleets: [governed, { ...printers, fleetId: 'spares' }] });
    expect(resolved.governors).toEqual([{ name: 'printing', run, roles: ['printing'], governs: { siteId: 'shop', fleetId: 'printers' } }]);
    expect(resolved.lines[0]).toMatchObject({ lineId: 'printers', stage: 1 });
    expect(resolved.lines[0]).not.toHaveProperty('governors');
    expect(resolveFleets({ fleets: [] }).governors).toEqual([]);
  });

  it('keys each fleet\'s provisioning workflow by site and id, and keeps it out of the stored fleet', () => {
    const resolved = resolveFleets({ fleets: [{ ...printers, provision: ' provisionMachine ' }, { ...printers, fleetId: 'spares' }] });
    expect(resolved.provisions).toEqual({ 'shop/printers': 'provisionMachine' });
    expect(resolved.lines[0]).not.toHaveProperty('provision');
    expect(() => resolveFleets({ fleets: [{ ...printers, provision: ' ' }] })).toThrow(/shop\/printers: provision must name a workflow/);
  });

  it('takes a machine\'s line as a topic level, and a whole stage', () => {
    const onLine = (line: unknown) => ({ ...DEMO_FLEET, machines: [{ ...DEMO_FLEET.machines[0], line }] }) as any;
    expect(() => validateLine(onLine('line-1'))).not.toThrow();
    expect(() => validateLine(onLine('line/1'))).toThrow(/line "line\/1" is not a valid topic level/);
    expect(() => validateLine({ ...DEMO_FLEET, stage: 2 })).not.toThrow();
    expect(() => validateLine({ ...DEMO_FLEET, stage: 1.5 })).toThrow(/stage/);
  });

  it('lets code seed an empty fleet for its machines to join, but not declare one', () => {
    const empty = { ...DEMO_FLEET, machines: [] };
    expect(() => validateLine(empty, { seed: true })).not.toThrow();
    expect(() => validateLine(empty)).toThrow('line has no machines');
    expect(servedLine(empty)).toBeNull();
  });
});
