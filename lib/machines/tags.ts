/**
 * A machine's tags, and the fleet's rules over them: the tags its rows carry
 * as facets, and the tag tuples no two of its machines may share.
 */

import type { LineDef, MachineDef } from '../../types/machines';

/** The tags every machine carries from where it is defined; any other tag is one of its attributes. */
export const MACHINE_TAG = { SITE: 'site', FLEET: 'fleet', LINE: 'line', PROCESS: 'process' } as const;
/** A tag name: letters, digits and underscores. */
export const TAG_KEY = /^[a-zA-Z0-9_]+$/;

/** Metadata keys a machine row owns; a fleet cannot stamp a facet over them. */
export const RESERVED_FACETS: ReadonlySet<string> = new Set([
  'siteId', 'lineId', 'fleetId', 'machineId', 'toMachine', 'fromMachine', 'op', 'args', 'schema_version',
]);
const RESERVED_PREFIX = 'accumulate_';

/** A machine's tags as their declared values: site, line, process and every attribute. */
export function machineTagValues(siteId: string, def: MachineDef): Record<string, string | number | boolean> {
  const tags: Record<string, string | number | boolean> = { [MACHINE_TAG.SITE]: siteId };
  if (def.line) tags[MACHINE_TAG.LINE] = def.line;
  if (def.process) tags[MACHINE_TAG.PROCESS] = def.process;
  for (const [key, value] of Object.entries(def.attributes ?? {})) tags[key] = value;
  return tags;
}

/** A machine's tags as text. */
export function machineTags(siteId: string, def: MachineDef): Record<string, string> {
  return Object.fromEntries(Object.entries(machineTagValues(siteId, def)).map(([k, v]) => [k, String(v)]));
}

function assertFacetKey(where: string, key: unknown): void {
  if (typeof key !== 'string' || !TAG_KEY.test(key)) throw new Error(`${where}: "${String(key)}" is not a tag name: letters, digits and underscores`);
  if (RESERVED_FACETS.has(key) || key.startsWith(RESERVED_PREFIX)) throw new Error(`${where}: "${key}" is a key machine rows own`);
}

/** Reject a fleet's `facets` and `unique` declarations, and any machines that break `unique`. */
export function validateTagRules(line: LineDef): void {
  const where = `${line.siteId}/${line.lineId}`;
  if (line.facets !== undefined) {
    if (!Array.isArray(line.facets)) throw new Error(`${where}: facets must list tag names`);
    line.facets.forEach((k) => assertFacetKey(`${where} facets`, k));
  }
  if (line.unique === undefined) return;
  if (!Array.isArray(line.unique) || !line.unique.every((t) => Array.isArray(t) && t.length > 0)) {
    throw new Error(`${where}: unique must list tag tuples, such as [["line", "position"]]`);
  }
  for (const tuple of line.unique) {
    tuple.forEach((k) => {
      if (typeof k !== 'string' || !TAG_KEY.test(k)) throw new Error(`${where} unique: "${String(k)}" is not a tag name`);
    });
    const holder = new Map<string, string>();
    for (const m of line.machines) {
      const tags = machineTags(line.siteId, m);
      if (!tuple.every((k) => k in tags)) continue;
      const value = tuple.map((k) => `${k}=${tags[k]}`).join(', ');
      const other = holder.get(value);
      if (other) throw new Error(`${m.machineId} and ${other} share ${value}; the fleet allows one machine for each`);
      holder.set(value, m.machineId);
    }
  }
}
