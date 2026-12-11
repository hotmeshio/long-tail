import type { LineDefinition, LineIndexRow, LineSort } from '../../api/machines';

/** The tone of a line at a glance: attention, running, or nothing led anywhere yet. */
export type LineTone = 'attention' | 'running' | 'idle';

export const LINE_TONE_DOT: Record<LineTone, string> = {
  attention: 'bg-status-warning',
  running: 'bg-status-success-graphic',
  idle: 'bg-text-quaternary',
};

export const LINE_TONE_LABEL: Record<LineTone, string> = {
  attention: 'needs attention',
  running: 'running',
  idle: 'idle',
};

/** Attention wins; a line with work in flight or a leader is running; otherwise idle. */
export function lineTone(row: LineIndexRow): LineTone {
  if (row.health.attention) return 'attention';
  if (row.leading || row.health.handoff > 0 || row.health.command > 0) return 'running';
  return 'idle';
}

export const SORT_OPTIONS: { value: LineSort; label: string }[] = [
  { value: 'attention', label: 'Attention first' },
  { value: 'site', label: 'Site, line and stage' },
  { value: 'updated', label: 'Recently changed' },
];

/** One production line on a site, or the site-wide cells (`line` null), with the fleets on it. */
export interface LineGroup {
  line: string | null;
  /** Each fleet narrowed to its machines on this line. */
  cells: LineIndexRow[];
  attention: number;
}

export interface SiteGroup {
  siteId: string;
  /** Site-wide first, then each line by name. */
  lines: LineGroup[];
  /** Fleets on the site, once each. */
  fleets: number;
  attention: number;
}

const byStage = (a: LineIndexRow, b: LineIndexRow) =>
  (a.stage ?? Number.MAX_SAFE_INTEGER) - (b.stage ?? Number.MAX_SAFE_INTEGER) || a.lineId.localeCompare(b.lineId);

/** The fleet as a cell of one line: only its machines there, counted. */
function cellOf(row: LineIndexRow, line: string | null): LineIndexRow {
  const machines = row.machines.filter((m) => (m.line ?? null) === line);
  return machines.length === row.machines.length ? row : { ...row, machines, health: { ...row.health, machines: machines.length } };
}

/**
 * Sites, in the order the page delivered them, each drawn as its lines of
 * cells: a fleet sits under every line its machines name, holding only its
 * machines there, and machines that name no line sit site-wide. Cells run in
 * stage order.
 */
export function groupBySiteLine(rows: LineIndexRow[]): SiteGroup[] {
  const sites = new Map<string, { rows: LineIndexRow[]; attention: number }>();
  for (const row of rows) {
    const site = sites.get(row.siteId) ?? { rows: [], attention: 0 };
    site.rows.push(row);
    if (row.health.attention) site.attention += 1;
    sites.set(row.siteId, site);
  }
  return [...sites.entries()].map(([siteId, site]) => {
    const lines = new Map<string | null, LineIndexRow[]>();
    for (const row of site.rows) {
      const names = [...new Set(row.machines.map((m) => m.line ?? null))];
      for (const line of names.length ? names : [null]) lines.set(line, [...(lines.get(line) ?? []), cellOf(row, line)]);
    }
    const order = [...lines.keys()].sort((a, b) => (a === null ? -1 : b === null ? 1 : a.localeCompare(b)));
    return {
      siteId,
      fleets: site.rows.length,
      attention: site.attention,
      lines: order.map((line) => {
        const cells = [...(lines.get(line) ?? [])].sort(byStage);
        return { line, cells, attention: cells.filter((c) => c.health.attention).length };
      }),
    };
  });
}

/** The starting point for a new declaration: a cell of presses on two lines, the fields a fleet needs. */
export const EXAMPLE_DEFINITION: LineDefinition = {
  siteId: 'site-2',
  fleetId: 'presses',
  stage: 2,
  machines: [
    { machineId: 'press-01', process: 'bond', cycleSec: 8, line: 'line-1' },
    { machineId: 'press-02', process: 'bond', cycleSec: 8, line: 'line-2' },
  ],
};

/** The definition the registry holds for a row, as text to edit. */
export function definitionText(def: LineDefinition): string {
  return `${JSON.stringify(def, null, 2)}\n`;
}

/** The fleet as the registry stores it; a server that sends no definition gives the summary fields. */
export function definitionOf(row: LineIndexRow): LineDefinition {
  if (row.definition) return row.definition;
  return {
    siteId: row.siteId,
    fleetId: row.lineId,
    machines: row.machines.map((m) => ({
      machineId: m.machineId,
      process: m.process,
      ...(m.address ? { address: m.address } : {}),
    })),
  };
}

/** Parse what was typed; a readable message names what is missing. */
export function parseDefinition(text: string): { ok: true; definition: LineDefinition } | { ok: false; message: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, message: `The definition is not JSON: ${(err as Error).message}` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, message: 'The definition must be an object.' };
  const def = parsed as Record<string, unknown>;
  if (typeof def.siteId !== 'string' || !def.siteId) return { ok: false, message: 'siteId is required.' };
  if (typeof (def.fleetId ?? def.lineId) !== 'string' || !(def.fleetId ?? def.lineId)) return { ok: false, message: 'fleetId is required.' };
  if (!Array.isArray(def.machines) || def.machines.length === 0) return { ok: false, message: 'machines must list at least one machine.' };
  for (const m of def.machines) {
    if (!m || typeof m !== 'object' || typeof (m as { machineId?: unknown }).machineId !== 'string' || typeof (m as { process?: unknown }).process !== 'string') {
      return { ok: false, message: 'Every machine needs a machineId and a process.' };
    }
  }
  return { ok: true, definition: def as unknown as LineDefinition };
}
