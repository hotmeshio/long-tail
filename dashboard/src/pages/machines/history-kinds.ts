/** The escalation types a machine's history shows, as the line protocol names them. */
export const MACHINE_ROW_TYPE = {
  WATCH: 'machine-watch',
  HANDOFF: 'handoff',
  COMMAND: 'machine-command',
  HOLD: 'machine-hold',
  ALARM: 'line-alarm',
  OFFLINE: 'machine-offline',
  REQUEST: 'machine-request',
  NOTICE: 'machine-notice',
  HANDOFF_ERROR: 'handoff-error',
  READY: 'machine-ready',
} as const;

/** Rows the gateway opens and settles itself: a machine's readies, jobs and commands. */
const MACHINE_KEPT: readonly string[] = [MACHINE_ROW_TYPE.READY, MACHINE_ROW_TYPE.HANDOFF, MACHINE_ROW_TYPE.COMMAND];

/** Open rows split by who acts on them: people, or the gateway keeping its own books. */
export function splitByActor<R extends { type?: string | null }>(rows: R[]): { people: R[]; machine: R[] } {
  const machine = rows.filter((r) => MACHINE_KEPT.includes(r.type ?? ''));
  return { people: rows.filter((r) => !machine.includes(r)), machine };
}

export const HISTORY_KIND_OPTIONS = [
  { value: MACHINE_ROW_TYPE.WATCH, label: 'Watches' },
  { value: MACHINE_ROW_TYPE.HANDOFF, label: 'Handoffs' },
  { value: MACHINE_ROW_TYPE.COMMAND, label: 'Commands' },
  { value: MACHINE_ROW_TYPE.HOLD, label: 'Holds' },
  { value: MACHINE_ROW_TYPE.ALARM, label: 'Alarms' },
  { value: MACHINE_ROW_TYPE.OFFLINE, label: 'Offline' },
  { value: MACHINE_ROW_TYPE.REQUEST, label: 'Requests' },
  { value: MACHINE_ROW_TYPE.NOTICE, label: 'Notices' },
  { value: MACHINE_ROW_TYPE.HANDOFF_ERROR, label: 'Handoff errors' },
  { value: MACHINE_ROW_TYPE.READY, label: 'Readies' },
];

export const HISTORY_STATUS_OPTIONS = [
  { value: 'pending', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'expired', label: 'Expired' },
];
