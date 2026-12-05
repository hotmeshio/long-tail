import type { MachineIndex, MachineIndexRow } from '../../../api/machine-index';

export function machine(machineId: string, patch: Partial<MachineIndexRow> = {}): MachineIndexRow {
  return {
    siteId: 'shop', fleetId: 'printers', machineId, process: 'print', role: 'line-print', address: `SN-${machineId}`,
    description: `printer ${machineId}`, enabled: true, attributes: {}, state: null, job: null,
    health: { offline: false, quiet: false, alarms: 0, people: 0, waiting: 0, working: 0, commands: 0, watches: 0, holds: 0, heldFor: null, attention: false },
    definition: { machineId, process: 'print', description: `printer ${machineId}`, cycleSec: 3600, recipes: { 'print-file': ['1'] } },
    ...patch,
  };
}

export function machineIndex(machines: MachineIndexRow[], states: Record<string, number> = {}): MachineIndex {
  return {
    machines, total: machines.length, limit: 100, offset: 0, declared: true,
    counts: {
      total: machines.length, states, offline: machines.filter((m) => m.health.offline).length,
      alarms: machines.filter((m) => m.health.alarms).length, attention: machines.filter((m) => m.health.attention).length,
      disabled: machines.filter((m) => !m.enabled).length,
    },
  };
}
