/**
 * The machine surface as the dashboard sees it: each declared line, the
 * leader's projection of a line, and the wire record of every message a
 * gateway reads or sends. No runtime values; the gateway builds these.
 */

export type MachineAddressing = 'declared' | 'learned';

export interface LineSummaryMachine {
  machineId: string;
  process: string;
  role: string;
  address: string | null;
  addressing: MachineAddressing;
  /** Command ops the line's codec declares beyond the control ops and `snapshot`. */
  rowOps?: readonly string[];
  /** Every op a command row may ask of the machine: the control ops its codec declares, `snapshot`, and the row ops. */
  commandOps: readonly string[];
  /** The JSON Schema each op's `args` must satisfy, for the ops that declare one. */
  opArgs?: Record<string, Record<string, unknown>>;
  /** The production line the machine serves, when it names one. */
  line?: string;
}

export interface LineSummary {
  siteId: string;
  lineId: string;
  machines: LineSummaryMachine[];
}

export interface HeldUnitView {
  unitId: string;
  carrierId: string | null;
  rowId: string;
}

export interface MachineRowsView {
  handoff: number;
  command: number;
  alarm: number;
  offlineRowId: string | null;
  quietRowId: string | null;
}

export interface MachineAlarmView {
  alarmId: string;
  level: string;
  raisedAt: string;
  rowId: string | null;
}

export interface MachineView {
  machineId: string;
  process: string;
  role: string;
  address: string | null;
  /** Null until the machine has been heard. */
  online: boolean | null;
  since: string | null;
  lastSeen: string | null;
  software: string | null;
  bootId: string | null;
  sessionId: string | null;
  heldUnits: HeldUnitView[];
  rows: MachineRowsView;
  alarms: MachineAlarmView[];
  /** The last snapshot's jobs, as the codec reported them. */
  jobs: unknown[];
}

export interface ContestedClaimView {
  address: string;
  station: string;
  rowId: string;
}

export interface LineView {
  siteId: string;
  lineId: string;
  leading: boolean;
  takenAt: string | null;
  machines: MachineView[];
  contested: ContestedClaimView[];
}

/** A replica that is not leading the line answers this. */
export interface StandingByView {
  siteId: string;
  lineId: string;
  leading: false;
}

/** The line view route's answer: the leader's view or standing by, with the line's summary from every replica. */
export type LineViewResponse = (LineView | StandingByView) & { summary: LineSummary };

export type WireDirection = 'in' | 'out';

export type WireKind = 'presence' | 'snapshot' | 'job' | 'alarm' | 'telemetry' | 'report' | 'ready' | 'cmd' | 'reply' | 'receipt' | 'unknown';

export type WireVerb = 'claim' | 'accumulate' | 'resolve' | 'create-row' | 'refuse' | 'hold' | 'unmatched' | 'unreadable' | 'ack' | 'none';

/** One thing the gateway did, or planned, for a message. */
export interface WireAction {
  verb: WireVerb;
  rowId?: string;
  itemKey?: string;
  detail?: string;
}

export interface WireEvent {
  type: 'machine.wire';
  siteId: string;
  lineId: string;
  machineId: string | null;
  address: string | null;
  direction: WireDirection;
  channel: string;
  topic: string;
  id: string | null;
  at: string;
  retained: boolean;
  kind: WireKind;
  /** Job event name, alarm action, command op, reply status. */
  event: string | null;
  /** One line, built from kind, event and unit or job ids. */
  summary: string;
  violations: string[];
  actions: WireAction[];
  /** The raw wire payload; builders only, stripped for everyone else before it reaches a browser. */
  payload?: unknown;
}

/** A dry run of one message: what the codec read and what the gateway would do. */
/** A read of the leader's wire window: newest first. */
export interface WireWindowQuery {
  limit?: number;
  machine?: string;
  direction?: WireDirection;
  kind?: WireKind;
  /** Only events after this time (ISO 8601). */
  since?: string;
}

export interface LineWireResponse {
  siteId: string;
  lineId: string;
  /** False from a replica that is not leading the line; its window is then empty. */
  leading: boolean;
  events: WireEvent[];
}

export interface InspectResult {
  kind: WireKind | null;
  event: string | null;
  summary: string | null;
  inspections: unknown[];
  violations: string[];
  actions: WireAction[];
}

// The Lines index: every line in the registry with how it is right now.

/** Pending rows on a line, counted by kind, with what they add up to. */
export interface LineHealth {
  /** Declared machines. */
  machines: number;
  offline: number;
  quiet: number;
  alarms: number;
  /** Rows waiting on a person: handoff errors, contract violations and machine registrations. */
  people: number;
  handoff: number;
  command: number;
  /** A machine offline, an active alarm, or a person needed. */
  attention: boolean;
}

/** Who declared the line: `start({ machines })` or the API. */
export type LineSource = 'code' | 'api';

export interface LineIndexRow extends LineSummary {
  source: LineSource;
  version: number;
  enabled: boolean;
  updatedAt: string;
  /** This replica leads the line now. */
  leading: boolean;
  health: LineHealth;
  /** The fleet as the registry stores it, every field, to edit and declare again. */
  definition: Record<string, unknown>;
  /** Where the fleet stands along its line, for display: lower first. */
  stage: number | null;
  /** The brokers that govern the fleet, by name. */
  governors: string[];
  /** The workflow that provisions the fleet's machines, when code names one. */
  provision: string | null;
}

/** A production line on a site: the fleets with a machine on it. */
export interface SiteLineSummary {
  line: string;
  fleets: number;
  /** Fleets on the line that need attention. */
  attention: number;
}

export interface SiteSummary {
  siteId: string;
  lines: number;
  /** Lines on the site that need attention. */
  attention: number;
  /** The production lines its machines name, each with the fleets on it. */
  machineLines: SiteLineSummary[];
}

export interface LineIndex {
  lines: LineIndexRow[];
  total: number;
  /** Every site in the registry, whatever the page shows. */
  sites: SiteSummary[];
  limit: number;
  offset: number;
}

/** One machine's pending work and condition, counted from its open escalations. */
export interface MachineHealth {
  /** A machine-offline escalation is open. */
  offline: boolean;
  quiet: boolean;
  alarms: number;
  /** Escalations waiting on a person about this machine: handoff errors, contract violations, registrations, and work a twin parks for a person (`machineState`). */
  people: number;
  /** Handoffs parked for it and not yet taken. */
  waiting: number;
  /** Handoffs it holds. */
  working: number;
  commands: number;
  watches: number;
  /** Open machine-hold escalations: while one stands the machine takes no work. */
  holds: number;
  /** The newest hold's reason. */
  heldFor: string | null;
  /** Offline, an alarm, a person needed, or held. */
  attention: boolean;
}

/** A machine in the machine index: its definition, where it is, and how it is now. */
export interface MachineIndexRow {
  siteId: string;
  fleetId: string;
  machineId: string;
  process: string;
  role: string;
  address: string | null;
  description: string;
  enabled: boolean;
  attributes: Record<string, string | number | boolean>;
  /** The production line the machine serves, when it names one. */
  line: string | null;
  /** Its tags: site, line, process and every attribute, as text. A filter may ask for any of them. */
  tags: Record<string, string>;
  health: MachineHealth;
  /** The state its twin last parked a watch for (the watch's subtype), when a twin watches it. */
  state: string | null;
  /** The order of the handoff it holds, when it holds one. */
  job: string | null;
  /** The machine as the registry stores it, every field, to edit and save back. */
  definition: Record<string, unknown>;
}

/** Machines by twin state and by condition, across the index's filters other than state. */
export interface MachineCounts {
  total: number;
  states: Record<string, number>;
  offline: number;
  alarms: number;
  attention: number;
  disabled: number;
}

export interface MachineIndex {
  machines: MachineIndexRow[];
  total: number;
  counts: MachineCounts;
  limit: number;
  offset: number;
}
