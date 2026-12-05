/**
 * The demo fleet (demo-fleet.json): three finishing machines, as the gateway
 * models a fleet (its `lineId` carries the fleet id). Any fleet file of the same
 * shape reads the same way.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

import { ADDRESSING, loadLine, loadLines, validateLine, type LineDef } from '../../../lib/machines/line';

export const DEMO_FLEET_PATH = join(__dirname, 'demo-fleet.json');

export const DEMO_FLEET: LineDef = loadLine(DEMO_FLEET_PATH);

/** The fleet in the file at `path`, or the demo fleet. */
export function readFleet(path?: string): LineDef {
  return loadLine(path, DEMO_FLEET);
}

/** Every fleet in `paths` (comma-separated), or the demo fleet. */
export function readFleets(paths?: string): LineDef[] {
  return loadLines(paths, DEMO_FLEET);
}

/** Station → the permanent address of the machine at it (MACHINE_FLEET_ADDRESSES), for a fleet that learns them. */
export function readAddresses(path?: string): Record<string, string> | null {
  return path ? JSON.parse(readFileSync(path, 'utf8')) as Record<string, string> : null;
}

/** The fleet as its machines know it: each machine with its own address. */
export function withAddresses(fleet: LineDef, addresses: Record<string, string> | null): LineDef {
  if (!addresses) return fleet;
  return validateLine({ ...fleet, machines: fleet.machines.map((m) => (addresses[m.machineId] ? { ...m, address: addresses[m.machineId] } : m)) });
}

/** The fleet as the gateway knows it: stations only, each learning its machine's address. */
export function learnedFleet(fleet: LineDef): LineDef {
  return validateLine({ ...fleet, addressing: ADDRESSING.LEARNED, machines: fleet.machines.map(({ address: _address, ...m }) => m) });
}
