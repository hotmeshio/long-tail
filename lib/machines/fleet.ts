/**
 * Fleets: what a deployment declares. Each fleet is the machines one gateway
 * hears and the codec they speak; `start()` resolves them into the gateway's
 * model of its machines, one gateway each.
 */

import type { LTBrokerConfig } from '../../types/broker';
import type { FleetDef, LineDef } from '../../types/machines';
import type { FleetCodecSource } from './protocol/codec';
import { loadLine, loadLines } from './line';
import { fleetLine } from './line-roles';

const keyOf = (line: Pick<LineDef, 'siteId' | 'lineId'>) => `${line.siteId}/${line.lineId}`;

/** A fleet read back as the deployment declared it. */
export function asFleet(line: LineDef): FleetDef {
  const { lineId, ...rest } = line;
  return { ...rest, fleetId: lineId };
}

/** The fleet at `path`, a JSON file naming `siteId`, `fleetId` and `machines`. */
export function loadFleet(path: string): FleetDef {
  return asFleet(loadLine(path));
}

/** Every fleet in `paths`, a comma-separated list of JSON files (MACHINE_FLEET_CONFIG); each once per site. */
export function loadFleets(paths: string): FleetDef[] {
  if (!paths.split(',').some((p) => p.trim())) throw new Error('no fleet definition: name one or more fleet files');
  return loadLines(paths).map(asFleet);
}

export interface FleetConfig {
  fleets?: FleetDef[];
  lines?: LineDef[];
  codecs?: Record<string, FleetCodecSource>;
}

export type ResolvedFleets<C> = Omit<C, 'fleets'> & {
  lines: LineDef[];
  /** Fleets that name their owner, keyed by site and id: `true` code, `false` the registry. */
  resets: Record<string, boolean>;
  /** Every fleet's governors, each bound to its fleet. */
  governors: LTBrokerConfig[];
  /** The workflow each fleet provisions its machines with, keyed by site and id. */
  provisions: Record<string, string>;
};

function provisionOf(fleet: FleetDef): string {
  const name = typeof fleet.provision === 'string' ? fleet.provision.trim() : '';
  if (!name) throw new Error(`fleet ${fleet.siteId}/${fleet.fleetId}: provision must name a workflow`);
  return name;
}

/** The gateways a configuration runs: every fleet, with its codec and its owner keyed by site and id. */
export function resolveFleets<C extends FleetConfig>(config: C): ResolvedFleets<C> {
  const { fleets = [], lines: declared = [], codecs: given, ...rest } = config;
  const codecs: Record<string, FleetCodecSource> = { ...given };
  const resets: Record<string, boolean> = {};
  const governors: LTBrokerConfig[] = [];
  const provisions: Record<string, string> = {};
  const lines = [...fleets.map((fleet) => {
    const line = fleetLine(fleet);
    if (fleet.codec) codecs[keyOf(line)] = fleet.codec;
    if (fleet.reset !== undefined) resets[keyOf(line)] = fleet.reset;
    if (fleet.provision !== undefined) provisions[keyOf(line)] = provisionOf(fleet);
    for (const governor of fleet.governors ?? []) governors.push({ ...governor, governs: { siteId: fleet.siteId, fleetId: fleet.fleetId } });
    return line;
  }), ...declared];
  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(keyOf(line))) throw new Error(`fleet ${keyOf(line)} is declared twice`);
    seen.add(keyOf(line));
  }
  return { ...rest, lines, resets, governors, provisions, ...(Object.keys(codecs).length ? { codecs } : {}) } as ResolvedFleets<C>;
}
