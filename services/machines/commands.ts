/**
 * Commands as rows. A host asks a machine to start, stop, pause, resume,
 * change over, cancel a job, report a snapshot, or do anything its codec
 * declares (`rowOps`), by parking a machine-command row on the machine's role,
 * from a workflow step or through the API, the same way it asks a person for
 * anything. The gateway sends the command and resolves the row with the
 * machine's reply (CommandResolution), so the step reads the outcome as data.
 */

import { fleetLine, machineById, machineRole } from '../../lib/machines/line-roles';
import type { FleetDef, LineDef } from '../../types/machines';
import { ROW_TYPE, rowFleetId, type CommandFacets } from './contracts';

/** Where a command goes: the machine and the role its rows land on. */
export interface CommandTarget {
  siteId: string;
  lineId: string;
  machineId: string;
  role: string;
}

/** The machine `machineId` in a fleet, as rows address it. */
export function commandTarget(fleet: FleetDef | LineDef, machineId: string): CommandTarget {
  const line = fleetLine(fleet);
  return { siteId: line.siteId, lineId: line.lineId, machineId, role: machineRole(machineById(line, machineId)) };
}

/** A machine as the machine index lists it, as rows address it. */
export function targetOf(machine: { siteId: string; fleetId: string; machineId: string; role: string }): CommandTarget {
  return { siteId: machine.siteId, lineId: machine.fleetId, machineId: machine.machineId, role: machine.role };
}

/** The row that asks a machine for `op`: pass it to conditional(), or create it through the API. */
export function commandRow(target: CommandTarget, op: string, args: Record<string, unknown> = {}) {
  const metadata: CommandFacets = { siteId: target.siteId, lineId: target.lineId, fleetId: target.lineId, machineId: target.machineId, op, args };
  const recipe = args.recipe as { id?: string; version?: string } | undefined;
  return {
    role: target.role,
    type: ROW_TYPE.MACHINE_COMMAND,
    subtype: op,
    description: recipe?.id ? `${target.machineId} runs ${op} to ${recipe.id} v${recipe.version}` : `${target.machineId} runs ${op}`,
    priority: 2,
    metadata: metadata as unknown as Record<string, unknown>,
  };
}

/** The row that holds a machine: no dispatch goes to it while the row is open, and whoever ends the hold resolves it. */
export function holdRow(target: CommandTarget, reason: string) {
  return {
    role: target.role,
    type: ROW_TYPE.MACHINE_HOLD,
    description: `${target.machineId} is held: ${reason}`,
    priority: 2,
    metadata: { siteId: target.siteId, lineId: target.lineId, fleetId: target.lineId, machineId: target.machineId, reason } as Record<string, unknown>,
  };
}

/** The row that marks a machine paced by ready as able to take one job; the dispatch it accepts resolves it. */
export function readyRow(target: CommandTarget, reason: string) {
  return {
    role: target.role,
    type: ROW_TYPE.MACHINE_READY,
    description: `${target.machineId} is ready: ${reason}`,
    priority: 2,
    metadata: { siteId: target.siteId, lineId: target.lineId, machineId: target.machineId, reason } as Record<string, unknown>,
  };
}

/** A machine-command row's facets; null when the fleet, machine or op is missing. */
export function readCommandFacets(md: Record<string, any> = {}): CommandFacets | null {
  const fleetId = rowFleetId(md);
  if (!md.siteId || !fleetId || !md.machineId || !md.op) return null;
  const args = md.args && typeof md.args === 'object' && !Array.isArray(md.args) ? md.args : {};
  return { siteId: String(md.siteId), lineId: fleetId, machineId: String(md.machineId), op: String(md.op), args };
}
