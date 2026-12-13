/**
 * The line: site, line and the machines on it, in route order, read from a
 * JSON file or passed in by the host. MACHINE_FLEET_CONFIG names one file, or
 * several separated by commas.
 */

import { readFileSync } from 'fs';

import type { FleetDef, LineDef, MachineDef, MachineIdent, MaterialDef, MeasurementDef } from '../../types/machines';
import { assertTopicLevel, clientIdOf } from './protocol';
import { fleetLine } from './line-roles';
import { validateTagRules } from './tags';

export type { FleetDef, LineDef, MachineDef, MaterialDef, MeasurementDef };
export {
  DEFAULT_EXIT_ROLE,
  DEFAULT_OPERATOR_ROLE,
  DEFAULT_QUALITY_ROLE,
  controllerId,
  controllerName,
  exitRole,
  fleetLine,
  machineById,
  machineRole,
  operatorRole,
  qualityRole,
  receiverRoles,
  stationRole,
  stationRoles,
} from './line-roles';

/** How a line knows its machines' addresses (`LineDef.addressing`). */
export const ADDRESSING = { DECLARED: 'declared', LEARNED: 'learned' } as const;

/** Whether the line learns this station's address from the machine that claims it. */
export function learnsAddress(line: LineDef, machineId: string): boolean {
  return line.addressing === ADDRESSING.LEARNED && !line.machines.find((m) => m.machineId === machineId)?.address;
}

/** How a machine is paced beyond its queue depth (`MachineDef.paceBy`). */
export const PACE_BY = { READY: 'ready' } as const;

/** Which machine puts a unit on its carrier plate and which takes it off. */
export const CARRIER_ROLE = { BIND: 'bind', RELEASE: 'release', NONE: 'none' } as const;
export type CarrierRole = typeof CARRIER_ROLE[keyof typeof CARRIER_ROLE];

/** Reject a line whose identifiers would not survive the topic mapping. */
export function validateLine(line: LineDef, opts: { seed?: boolean } = {}): LineDef {
  assertTopicLevel('siteId', line.siteId);
  assertTopicLevel('lineId', line.lineId);
  // A fleet code seeds for the registry may start empty: its machines join through the API.
  if (!Array.isArray(line.machines) || (!line.machines.length && !opts.seed)) throw new Error('line has no machines');
  if (line.stage !== undefined && !(Number.isInteger(line.stage) && line.stage >= 0)) throw new Error('stage must be a whole number of at least 0');
  if (line.addressing && !Object.values(ADDRESSING).includes(line.addressing)) {
    throw new Error(`addressing must be one of ${Object.values(ADDRESSING).join(', ')}`);
  }
  const seen = new Set<string>();
  const addresses = new Set<string>();
  for (const m of line.machines) {
    assertTopicLevel('machineId', m.machineId);
    if (seen.has(m.machineId)) throw new Error(`duplicate machineId "${m.machineId}"`);
    seen.add(m.machineId);
    if (!learnsAddress(line, m.machineId)) {
      const address = m.address ?? m.machineId;
      assertTopicLevel('address', address);
      if (addresses.has(address)) throw new Error(`duplicate address "${address}"`);
      addresses.add(address);
    }
    if (!(m.cycleSec > 0)) throw new Error(`${m.machineId}: cycleSec must be positive`);
    if (m.queueDepth !== undefined && !(Number.isInteger(m.queueDepth) && m.queueDepth >= 1)) {
      throw new Error(`${m.machineId}: queueDepth must be a whole number of at least 1`);
    }
    if (m.paceBy !== undefined && !Object.values(PACE_BY).includes(m.paceBy)) {
      throw new Error(`${m.machineId}: paceBy must be one of ${Object.values(PACE_BY).join(', ')}`);
    }
    if (m.enabled !== undefined && typeof m.enabled !== 'boolean') throw new Error(`${m.machineId}: enabled must be true or false`);
    if (m.line !== undefined) assertTopicLevel(`${m.machineId}: line`, m.line);
    if (m.attributes !== undefined) {
      const scalar = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v);
      if (!m.attributes || typeof m.attributes !== 'object' || Array.isArray(m.attributes) || !Object.values(m.attributes).every(scalar)) {
        throw new Error(`${m.machineId}: attributes must map names to strings, numbers or booleans`);
      }
    }
  }
  validateTagRules(line);
  return line;
}

/** The line at `path` (JSON), or `fallback` when no path is given. */
export function loadLine(path: string | undefined, fallback?: LineDef): LineDef {
  if (!path) {
    if (!fallback) throw new Error('no fleet definition: set MACHINE_FLEET_CONFIG or pass one');
    return validateLine(fallback);
  }
  return validateLine(fleetLine(JSON.parse(readFileSync(path, 'utf8')) as FleetDef | LineDef));
}

/** Every line in `paths`, a comma-separated list of JSON files (MACHINE_FLEET_CONFIG); each site and line once. */
export function loadLines(paths: string | undefined, fallback?: LineDef): LineDef[] {
  const list = (paths ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  if (!list.length) return [loadLine(undefined, fallback)];
  const lines = list.map((p) => loadLine(p));
  const seen = new Set<string>();
  for (const line of lines) {
    const key = `${line.siteId}/${line.lineId}`;
    if (seen.has(key)) throw new Error(`fleet ${key} is declared twice in MACHINE_FLEET_CONFIG`);
    seen.add(key);
  }
  return lines;
}

/** The fleet as its gateway runs it: only the machines in service; null when none is. */
export function servedLine(line: LineDef): LineDef | null {
  const machines = line.machines.filter((m) => m.enabled !== false);
  if (!machines.length) return null;
  return machines.length === line.machines.length ? line : { ...line, machines };
}

export function identOf(fleet: FleetDef | LineDef, machineId: string): MachineIdent {
  const line = fleetLine(fleet);
  const address = line.machines.find((m) => m.machineId === machineId)?.address;
  return { siteId: line.siteId, lineId: line.lineId, machineId, ...(address ? { address } : {}) };
}

/** The broker identity of each machine whose address the line declares, {site}-{line}-{address}. */
export function clientIds(group: FleetDef | LineDef): string[] {
  const line = fleetLine(group);
  return line.machines.filter((m) => !learnsAddress(line, m.machineId)).map((m) => clientIdOf(identOf(line, m.machineId)));
}

/**
 * What the gateway runs on: the fleet without its facts. Each machine's attributes,
 * description and production line, and the fleet's stage and tag rules, are read by the
 * index, search and rows, never by the gateway, codec or transport.
 */
export function routingOf(line: LineDef): LineDef {
  const { stage: _stage, facets: _facets, unique: _unique, ...rest } = line;
  return {
    ...rest,
    machines: line.machines.map(({ attributes: _attributes, description: _description, line: _line, ...m }) => ({ ...m, description: '' })),
  };
}
