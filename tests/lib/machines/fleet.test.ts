import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { loadFleet, loadFleets, resolveFleets } from '../../../lib/machines/fleet';
import { clientIds, controllerId, exitRole, fleetLine, identOf, loadLine, servedLine, validateLine } from '../../../lib/machines/line';
import { bridgeId } from '../../../lib/machines/site/site-conf';
import { genericCodec } from '../../../lib/machines/protocol/codec';
import { DEFAULT_LINE } from '../../../examples/workflows/machine-line/line';
import type { FleetDef } from '../../../types/machines';

const EXAMPLE = join(__dirname, '../../../examples/workflows/machine-line');
const NORTH = join(EXAMPLE, 'factory-line.json');
const SOUTH = join(EXAMPLE, 'factory-line-south.json');

const codec = genericCodec({ root: 'line/v1' });
const printers: FleetDef = { siteId: 'shop', fleetId: 'printers', codec, machines: DEFAULT_LINE.machines };

describe('fleetLine', () => {
  it('models a fleet by its id, without its codec', () => {
    const line = fleetLine(printers);
    expect(line).toMatchObject({ siteId: 'shop', lineId: 'printers', machines: DEFAULT_LINE.machines });
    expect(line).not.toHaveProperty('fleetId');
    expect(line).not.toHaveProperty('codec');
  });

  it('returns a line unchanged', () => {
    expect(fleetLine(DEFAULT_LINE)).toBe(DEFAULT_LINE);
  });

  it('names a fleet\'s controller, bridge and machine clients as its line', () => {
    const line = fleetLine(printers);
    expect(controllerId(printers)).toBe(controllerId(line));
    expect(bridgeId(printers)).toBe('shop-printers-bridge');
    expect(clientIds(printers)).toEqual(clientIds(line));
    expect(exitRole(printers)).toBe(exitRole(line));
  });

  it('gives identOf the same ident for a fleet as for its line', () => {
    const id = DEFAULT_LINE.machines[0].machineId;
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
    const resolved = resolveFleets({ fleets: [printers], lines: [DEFAULT_LINE] });
    expect(resolved.lines.map((l) => `${l.siteId}/${l.lineId}`)).toEqual(['shop/printers', `${DEFAULT_LINE.siteId}/${DEFAULT_LINE.lineId}`]);
  });

  it('keeps codecs named by site and id beside fleet codecs', () => {
    const other = genericCodec({ root: 'other/v1' });
    expect(resolveFleets({ fleets: [printers], codecs: { 'site-9/x': other } }).codecs).toEqual({ 'site-9/x': other, 'shop/printers': codec });
  });

  it('refuses a fleet declared twice', () => {
    const same = { ...DEFAULT_LINE, siteId: 'shop', lineId: 'printers' };
    expect(() => resolveFleets({ fleets: [printers], lines: [same] })).toThrow(/shop\/printers is declared twice/);
    expect(() => resolveFleets({ fleets: [printers, printers] })).toThrow(/declared twice/);
  });

  it('resolves an empty configuration to no gateways', () => {
    expect(resolveFleets({})).toEqual({ lines: [], resets: {} });
  });
});

describe('machines in service', () => {
  it('serves only enabled machines, the fleet unchanged when all are', () => {
    expect(servedLine(DEFAULT_LINE)).toBe(DEFAULT_LINE);
    const off = { ...DEFAULT_LINE, machines: DEFAULT_LINE.machines.map((m, i) => (i === 0 ? { ...m, enabled: false } : m)) };
    expect(servedLine(off)!.machines.map((m) => m.machineId)).toEqual(DEFAULT_LINE.machines.slice(1).map((m) => m.machineId));
    expect(servedLine({ ...DEFAULT_LINE, machines: DEFAULT_LINE.machines.map((m) => ({ ...m, enabled: false })) })).toBeNull();
  });

  it('accepts scalar attributes and refuses anything else', () => {
    const withAttrs = (attributes: unknown) => ({ ...DEFAULT_LINE, machines: [{ ...DEFAULT_LINE.machines[0], attributes }] }) as any;
    expect(() => validateLine(withAttrs({ model: 'x', bay: 2, heated: false }))).not.toThrow();
    expect(() => validateLine(withAttrs({ nested: { a: 1 } }))).toThrow(/attributes/);
    expect(() => validateLine(withAttrs(['a']))).toThrow(/attributes/);
    expect(() => validateLine({ ...DEFAULT_LINE, machines: [{ ...DEFAULT_LINE.machines[0], enabled: 'no' }] } as any)).toThrow(/enabled/);
  });
});
