/**
 * One machine at a time: add a machine to a running fleet, change its facts,
 * take it out of service, or remove it, through the registry. Each change is
 * one write of the fleet's definition under the fleet's row lock, so
 * concurrent changes apply in turn and none is lost. The fleet then runs on
 * the new definition on every replica; a change to facts alone leaves its
 * gateway running. The server keeps running.
 */

import { getPool } from '../../lib/db';
import type { LineDef, MachineDef } from '../../lib/machines/line';
import { machineTags } from '../../lib/machines/tags';
import { ROW_TYPE } from './contracts';
import { announceFacetRows } from './facet-rows';
import { applyMachineChange, assertMachineChange, type MachineChange } from './machine-change';
import { LINE_SOURCE, type LineRecord } from './registry';
import { withFleetLock, type FleetChange } from './registry-lock';
import { announceLine, codeOwnsFleet } from './registry-sync';
import type { LineSurface } from './surface';

export class NoSuchFleet extends Error {
  constructor(readonly siteId: string, readonly fleetId: string) {
    super(`no fleet ${siteId}/${fleetId}`);
  }
}

export class NoSuchMachine extends Error {
  constructor(readonly siteId: string, readonly fleetId: string, readonly machineId: string) {
    super(`no machine ${machineId} in fleet ${siteId}/${fleetId}`);
    this.name = 'NoSuchMachine';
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

/** One machine as the registry holds it now. */
export interface MachineRecord {
  siteId: string;
  fleetId: string;
  machine: MachineDef;
  /** Its tags as text: site, line, process and every attribute. */
  tags: Record<string, string>;
  /** The fleet's version this was read at. */
  version: number;
}

/** A change to one machine: the fleet after it, the machine, and whether the registry changed. */
export interface MachineUpdate {
  line: LineRecord;
  machine: MachineDef;
  changed: boolean;
}

function assertRegistryOwned(record: LineRecord): void {
  if (record.source === LINE_SOURCE.CODE && codeOwnsFleet(record.siteId, record.lineId)) throw new FleetOwnedByCode(record.siteId, record.lineId);
}

/** Change the fleet under its lock, then run it and tell the other replicas when it changed. */
async function changeFleet(surface: LineSurface, siteId: string, fleetId: string, change: FleetChange, expectedVersion?: number): Promise<LineRecord> {
  const out = await withFleetLock(siteId, fleetId, (current) => {
    assertRegistryOwned(current);
    return change(current);
  }, expectedVersion);
  if (!out) throw new NoSuchFleet(siteId, fleetId);
  return out.changed ? announceLine(surface, out.record, { roles: true }) : out.record;
}

const MACHINE_OF = `
  SELECT l.version, m AS def
  FROM lt_machine_lines l, jsonb_array_elements(l.definition->'machines') AS m
  WHERE l.site_id = $1 AND l.line_id = $2 AND m->>'machineId' = $3`;

/** The machine as the registry holds it now, or null when its fleet has no such machine. */
export async function machineOf(siteId: string, fleetId: string, machineId: string): Promise<MachineRecord | null> {
  const { rows } = await getPool().query(MACHINE_OF, [siteId, fleetId, machineId]);
  if (!rows.length) return null;
  const machine = rows[0].def as MachineDef;
  return { siteId, fleetId, machine, tags: machineTags(siteId, machine), version: rows[0].version };
}

/** Add the machine, or replace the one with its id. `expectedVersion` refuses a change made from a stale read. */
export async function putMachine(surface: LineSurface, siteId: string, fleetId: string, machine: MachineDef, expectedVersion?: number): Promise<LineRecord> {
  const record = await changeFleet(surface, siteId, fleetId, (current) => {
    const machines = current.definition.machines.some((m) => m.machineId === machine.machineId)
      ? current.definition.machines.map((m) => (m.machineId === machine.machineId ? machine : m))
      : [...current.definition.machines, machine];
    return { ...current.definition, machines };
  }, expectedVersion);
  await announceFacetRows(record.definition, machine.machineId);
  return record;
}

/**
 * Change one machine's facts: its line, description, or attributes set or removed.
 * The fleet's `unique` rules hold across the change. Its gateway keeps running.
 */
export async function updateMachine(
  surface: LineSurface, siteId: string, fleetId: string, machineId: string, change: MachineChange, expectedVersion?: number,
): Promise<MachineUpdate> {
  assertMachineChange(change);
  const out = await withFleetLock(siteId, fleetId, (current) => {
    assertRegistryOwned(current);
    const i = current.definition.machines.findIndex((m) => m.machineId === machineId);
    if (i < 0) throw new NoSuchMachine(siteId, fleetId, machineId);
    const machines = [...current.definition.machines];
    machines[i] = applyMachineChange(machines[i], change);
    return { ...current.definition, machines };
  }, expectedVersion);
  if (!out) throw new NoSuchFleet(siteId, fleetId);
  const line = out.changed ? await announceLine(surface, out.record, { roles: false }) : out.record;
  if (out.changed) await announceFacetRows(line.definition, machineId);
  return { line, machine: line.definition.machines.find((m) => m.machineId === machineId)!, changed: out.changed };
}

const PENDING_FOR_MACHINE = `
  SELECT COUNT(*)::int AS n FROM public.lt_escalations
  WHERE status = 'pending' AND type <> '${ROW_TYPE.MACHINE_WATCH}'
    AND metadata->>'siteId' = $1 AND COALESCE(metadata->>'fleetId', metadata->>'lineId') = $2
    AND (metadata->>'toMachine' = $3 OR metadata->>'fromMachine' = $3 OR metadata->>'machineId' = $3)`;

/** Remove the machine. Refused while it holds open escalations, and for the fleet's last machine. Null when it is not there. */
export async function removeMachine(surface: LineSurface, siteId: string, fleetId: string, machineId: string, expectedVersion?: number): Promise<LineRecord | null> {
  let found = false;
  const record = await changeFleet(surface, siteId, fleetId, async (current): Promise<LineDef | null> => {
    const machines = current.definition.machines;
    if (!machines.some((m) => m.machineId === machineId)) return null;
    found = true;
    if (machines.length === 1) throw new Error(`${machineId} is the last machine in ${siteId}/${fleetId}; retire the fleet instead`);
    const { rows } = await getPool().query(PENDING_FOR_MACHINE, [siteId, fleetId, machineId]);
    if (rows[0].n > 0) throw new MachineHoldsWork(machineId, rows[0].n);
    return { ...current.definition, machines: machines.filter((m) => m.machineId !== machineId) };
  }, expectedVersion);
  return found ? record : null;
}
