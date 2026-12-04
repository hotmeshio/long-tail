/**
 * One machine at a time: add a machine to a running fleet, change it, take it
 * out of service, or remove it, through the registry. Each change is one
 * versioned write of the fleet's definition, and the fleet runs again on it
 * on every replica, with a codec made for the new definition. The server
 * keeps running.
 */

import { getPool } from '../../lib/db';
import type { LineDef, MachineDef } from '../../lib/machines/line';
import { ROW_TYPE } from './contracts';
import { LINE_SOURCE, getLine, type LineRecord } from './registry';
import { codeOwnsFleet, declareLine } from './registry-sync';
import type { LineSurface } from './surface';

export class NoSuchFleet extends Error {
  constructor(readonly siteId: string, readonly fleetId: string) {
    super(`no fleet ${siteId}/${fleetId}`);
  }
}

export class FleetOwnedByCode extends Error {
  constructor(readonly siteId: string, readonly fleetId: string) {
    super(`fleet ${siteId}/${fleetId} is declared in code and owned by it; change it there, or declare it with reset: false so the registry owns it`);
  }
}

export class MachineHoldsWork extends Error {
  constructor(readonly machineId: string, readonly pending: number) {
    super(`${machineId} holds ${pending} open escalation${pending === 1 ? '' : 's'}; take it out of service instead, or end them first`);
  }
}

async function fleetRecord(siteId: string, fleetId: string): Promise<LineRecord> {
  const record = await getLine(siteId, fleetId);
  if (!record) throw new NoSuchFleet(siteId, fleetId);
  if (record.source === LINE_SOURCE.CODE && codeOwnsFleet(siteId, fleetId)) throw new FleetOwnedByCode(siteId, fleetId);
  return record;
}

/** Add the machine, or replace the one with its id. `expectedVersion` guards against a concurrent change. */
export async function putMachine(surface: LineSurface, siteId: string, fleetId: string, machine: MachineDef, expectedVersion?: number): Promise<LineRecord> {
  const record = await fleetRecord(siteId, fleetId);
  const machines = record.definition.machines.some((m) => m.machineId === machine.machineId)
    ? record.definition.machines.map((m) => (m.machineId === machine.machineId ? machine : m))
    : [...record.definition.machines, machine];
  const def: LineDef = { ...record.definition, machines };
  return declareLine(surface, def, expectedVersion ?? record.version);
}

const PENDING_FOR_MACHINE = `
  SELECT COUNT(*)::int AS n FROM public.lt_escalations
  WHERE status = 'pending' AND type <> '${ROW_TYPE.MACHINE_WATCH}'
    AND metadata->>'siteId' = $1 AND COALESCE(metadata->>'fleetId', metadata->>'lineId') = $2
    AND (metadata->>'toMachine' = $3 OR metadata->>'fromMachine' = $3 OR metadata->>'machineId' = $3)`;

/** Remove the machine. Refused while it holds open escalations, and for the fleet's last machine. */
export async function removeMachine(surface: LineSurface, siteId: string, fleetId: string, machineId: string, expectedVersion?: number): Promise<LineRecord | null> {
  const record = await fleetRecord(siteId, fleetId);
  if (!record.definition.machines.some((m) => m.machineId === machineId)) return null;
  if (record.definition.machines.length === 1) throw new Error(`${machineId} is the last machine in ${siteId}/${fleetId}; retire the fleet instead`);
  const { rows } = await getPool().query(PENDING_FOR_MACHINE, [siteId, fleetId, machineId]);
  if (rows[0].n > 0) throw new MachineHoldsWork(machineId, rows[0].n);
  const def: LineDef = { ...record.definition, machines: record.definition.machines.filter((m) => m.machineId !== machineId) };
  return declareLine(surface, def, expectedVersion ?? record.version);
}
