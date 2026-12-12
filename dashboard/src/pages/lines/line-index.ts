import type { LineDefinition, LineIndexRow } from '../../api/machines';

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
