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
} as const;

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
];

export const HISTORY_STATUS_OPTIONS = [
  { value: 'pending', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'expired', label: 'Expired' },
];
