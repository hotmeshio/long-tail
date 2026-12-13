import { NO_STATE, tagOfSort, tagSort, type MachineIndexRow, type MachineSort } from '../../api/machine-index';

/** A machine at a glance: attention, out of service, at work, or idle. */
export type MachineTone = 'attention' | 'disabled' | 'working' | 'idle';

export const MACHINE_TONE_DOT: Record<MachineTone, string> = {
  attention: 'bg-status-warning',
  disabled: 'bg-surface-border',
  working: 'bg-status-success-graphic',
  idle: 'bg-text-quaternary',
};

export const MACHINE_TONE_LABEL: Record<MachineTone, string> = {
  attention: 'needs attention',
  disabled: 'out of service',
  working: 'at work',
  idle: 'idle',
};

export function machineTone(row: MachineIndexRow): MachineTone {
  if (!row.enabled) return 'disabled';
  if (row.health.attention) return 'attention';
  if (row.health.working > 0 || row.health.commands > 0) return 'working';
  return 'idle';
}

/** What is wrong with the machine, in a few words; empty when nothing is. */
export function conditionOf(row: MachineIndexRow): string {
  const parts: string[] = [];
  if (!row.enabled) parts.push('out of service');
  if (row.health.offline) parts.push('offline');
  else if (row.health.quiet) parts.push('quiet');
  if (row.health.alarms) parts.push(`${row.health.alarms} alarm${row.health.alarms === 1 ? '' : 's'}`);
  if (row.health.people) parts.push(`${row.health.people} open escalation${row.health.people === 1 ? '' : 's'}`);
  if (row.health.holds) parts.push('held');
  return parts.join(' · ');
}

/** Attributes on one line: `model P · bay 3 · heated yes`. */
export function attributesLine(attributes: MachineIndexRow['attributes']): string {
  return Object.entries(attributes)
    .map(([k, v]) => `${k} ${typeof v === 'boolean' ? (v ? 'yes' : 'no') : v}`)
    .join(' · ');
}

export const MACHINE_SORT_OPTIONS: { value: MachineSort; label: string }[] = [
  { value: 'attention', label: 'None' },
  { value: 'site', label: 'Site' },
  { value: 'fleet', label: 'Fleet' },
  { value: 'line', label: 'Line' },
  { value: 'process', label: 'Process' },
  { value: 'state', label: 'State' },
];

/** Tags the named sorts already group by. */
const NAMED_GROUP_TAGS = new Set(['site', 'fleet', 'line', 'process']);

const labelOf = (key: string) => key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');

/** The named sorts, then a group for each tag the fleets stamp on their rows, such as Cell. */
export function machineSortOptions(facets: string[]): { value: MachineSort; label: string }[] {
  return [...MACHINE_SORT_OPTIONS, ...facets.filter((k) => !NAMED_GROUP_TAGS.has(k)).map((k) => ({ value: tagSort(k), label: labelOf(k) }))];
}

export interface MachineGroup {
  key: string;
  label: string;
  /** The band's title from the top down, such as site, line, fleet. */
  path: string[];
  machines: MachineIndexRow[];
  attention: number;
}

/** Where a row's band sits: a fleet band reads site, then line, then fleet. */
const GROUP_KEY: Partial<Record<MachineSort, (row: MachineIndexRow) => { key: string; path: string[] }>> = {
  fleet: (r) => ({ key: `${r.siteId}/${r.line ?? ''}/${r.fleetId}`, path: [r.siteId, ...(r.line ? [r.line] : []), r.fleetId] }),
  site: (r) => ({ key: r.siteId, path: [r.siteId] }),
  line: (r) => ({ key: r.line ?? '', path: [r.line ?? 'Site-wide'] }),
  process: (r) => ({ key: r.process, path: [r.process] }),
  state: (r) => ({ key: r.state ?? NO_STATE, path: [r.state ?? 'no twin'] }),
};

/** The separator between the levels of a band's title. */
export const GROUP_PATH_SEPARATOR = ' | ';

/** Rows under the heading their sort puts them in, in page order; null when the sort has no headings. */
export function groupMachines(rows: MachineIndexRow[], sort: MachineSort): MachineGroup[] | null {
  const tag = tagOfSort(sort);
  const keyOf = tag
    ? (r: MachineIndexRow) => ({ key: r.tags?.[tag] ?? '', path: [r.tags?.[tag] ?? `No ${labelOf(tag).toLowerCase()}`] })
    : GROUP_KEY[sort];
  if (!keyOf) return null;
  const groups = new Map<string, MachineGroup>();
  for (const row of rows) {
    const { key, path } = keyOf(row);
    const group = groups.get(key) ?? { key, label: path.join(GROUP_PATH_SEPARATOR), path, machines: [], attention: 0 };
    group.machines.push(row);
    if (row.health.attention) group.attention += 1;
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** States in the order a count strip shows them: most machines first, machines with no twin last. */
export function stateOrder(states: Record<string, number>): [string, number][] {
  return Object.entries(states).sort(([a, na], [b, nb]) => (a === NO_STATE ? 1 : b === NO_STATE ? -1 : nb - na || a.localeCompare(b)));
}
