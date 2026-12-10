/**
 * What the gateway knows: the open handoff rows (from escalation events, so a
 * replay rebuilds it), recently closed ones and how they ended (so replayed
 * machine events are recognized as done), open alarm rows, open watches, and
 * each machine's link: presence, last message, software and boot id.
 */

import type { HandoffFacets, TraceEntry } from '../contracts';
import type { LineDef } from '../../../lib/machines/line';
import { ALARM_IDS, CONTROL_OPS, type AlarmIds } from '../../../lib/machines/protocol';
import type { ContestedClaimView, LineView } from '../../../types/machines-view';
import { dispatchJobs } from './jobs';
import { projectLine } from './project';
import { mergeTrace } from './trace';
import { WatchBook } from './watch/book';
import type { NamedReducer } from './watch/reducers';
import type { CodecVocabulary } from './watch/vocabulary';

/**
 * WAITING: the machine has no room yet (pacing.ts); the row waits in its role queue.
 * ARRIVING: the job goes out once its units arrive at the receiver (codec `dispatchOn: arrival`).
 */
export const DISPATCH_STATE = {
  NONE: 'none', WAITING: 'waiting', ARRIVING: 'arriving', PENDING: 'pending', ACCEPTED: 'accepted', REFUSED: 'refused',
} as const;
export type DispatchState = typeof DISPATCH_STATE[keyof typeof DISPATCH_STATE];

export const ROW_END = { RESOLVED: 'resolved', CANCELLED: 'cancelled', EXPIRED: 'expired' } as const;
export type RowEnd = typeof ROW_END[keyof typeof ROW_END];

export interface HandoffRow extends HandoffFacets {
  id: string;
  role: string;
  dispatch: DispatchState;
  ended?: RowEnd;
  /** Finished-unit records already on the row's metadata (trace.ts). */
  trace?: TraceEntry[];
  /** Each unit's arrival event, as its receiver reported it (dispatch on arrival). */
  arrivals?: Record<string, Record<string, any>>;
  /** Dispatch commands accepted as preparing; on arrival dispatch the row is received once each is ready. */
  awaitingReady?: Set<string>;
  /** Jobs the machine said were ready before the dispatch recorded what it waits for. */
  readyEarly?: Set<string>;
  /** The claim the dispatch has out; a ready that completes the row waits for it. */
  claiming?: Promise<unknown>;
  /** Lifecycle item keys already on the row (lifecycle.ts). */
  noted?: string[];
  /** Parked with a limit on its items, which lifecycle notes must never use up. */
  capped?: boolean;
  /** Names its own items in `metadata.watch`, so lifecycle notes leave it alone (watch/handoff-watch.ts). */
  watched?: boolean;
  /** When the row was created (epoch ms). */
  createdAt?: number;
  /** When its last unit arrived (epoch ms, dispatch on arrival); its dispatch windows count from here, else from createdAt. */
  dueAt?: number;
}

export interface AlarmTrack {
  machineId: string;
  alarmId: string;
  /** When the machine raised it; a reused alarm id with a new time is a new alarm. */
  raisedAt?: string;
  level?: string;
  rowId?: string;
  /** Created and not yet resolved by anyone. */
  open: boolean;
  /** Rows the alarm paused, noted again when it clears. */
  noted?: string[];
}

/** An open machine-request row this gateway answers (plan-request.ts). */
/** A parked request or notice row the gateway watches until it ends. */
export interface RequestTrack {
  rowId: string;
  /** machine-request (answered and sent) or machine-notice (recorded; nothing sent). */
  type: string;
  machineId: string;
  /** The command a request's answer is sent as; a notice has none. */
  op?: string;
  ref: string;
  /** When the row was created (epoch ms); its window counts from here. */
  createdAt: number;
  withinMs?: number;
  /** An answer is being sent; a second event for the row sends nothing. */
  sending?: boolean;
  /** An overdue row was raised for it, by this gateway or an earlier one. */
  overdue?: boolean;
  overdueRowId?: string;
}

export interface LinkTrack {
  online: boolean;
  since: number;
  lastSeen: number;
  rowId?: string;
  quietRowId?: string;
  watching?: boolean;
  software?: string;
  bootId?: string;
  /** The machine's connection, when its presence names one; a new one while online is a reconnect to resync. */
  sessionId?: string;
  /** Why the machine went offline, when its presence said. */
  reason?: string;
  /** The jobs its last snapshot listed, as the codec reported them. */
  jobs?: unknown[];
}

/** One unit a machine holds: the job it arrived under. */
export interface HeldUnit {
  unitId: string;
  jobId: string;
}

function copyInto<K, V>(from: Map<K, V>, into: Map<K, V>, clone: (v: V) => V = (v) => v): void {
  for (const [k, v] of from) into.set(k, clone(v));
}

const CLOSED_LIMIT = 2_000;

export class GatewayState {
  /** Units one dispatch may carry, from the codec; null when any number may. */
  unitsPerDispatch: number | null = null;
  /** Jobs go to a receiver once its units arrive there, from the codec. */
  dispatchOnArrival = false;
  /** The line protocol's control ops the machines have, from the codec. */
  controlOps: readonly string[] = CONTROL_OPS;
  /** Commands of the machines' own that a machine-command row may ask for, from the codec. */
  rowOps: readonly string[] = [];
  /** The JSON Schema each row op's args must satisfy, from the codec. */
  opArgs: Readonly<Record<string, Record<string, unknown>>> = {};
  /** How long each row op waits after a `preparing` reply for the final one, from the codec. */
  settleMs: Readonly<Record<string, number>> = {};
  /** Row ops the machines never reply to: sent once, done on publish. */
  oneWayOps: ReadonlySet<string> = new Set();
  /** Note each job's start, progress steps and pauses on the row that holds it (lifecycle.ts). */
  lifecycle = false;
  /** Active alarms are retained on the broker; otherwise snapshots list them (codec.ts retainedAlarms). */
  retainedAlarms = false;
  /** A machine's finish hands its unit on to a handoff out of it (codec.ts finishedHandsOff). */
  finishedHandsOff = true;
  /** What an alarm id names, from the codec (codec.ts alarmIds). */
  alarmIds: AlarmIds = ALARM_IDS.RECURRING;
  /** Reading the broker's retained messages on taking the line; a snapshot read back may be older than its alarms. */
  readingRetained = false;
  /** When this gateway took the line (epoch ms); a command for an older row may have been sent by an earlier one. */
  takenAt = 0;
  /** With lifecycle notes, progress is noted each time it crosses this many percent; 0 notes none. */
  progressStep = 25;
  /** While reconciling, new handoffs wait so pacing sees the whole line before anything is sent. */
  holdDispatch = false;
  /** Machines paced by ready (`MachineDef.paceBy`) → the role their ready rows park on, from the line. */
  readyPaced: ReadonlyMap<string, string> = new Map();
  /** Open machine-ready rows no dispatch has spent → the machine each marks ready (ready.ts). */
  readonly readyRows = new Map<string, string>();
  /** Readies spent on a dispatch the machine has not accepted yet: handoff row → the ready row and its machine. */
  readonly readySpent = new Map<string, { readyRowId: string; machineId: string }>();
  /** Machines whose ready row is being raised. */
  readonly readyCreating = new Set<string>();
  /** Open machine-hold rows → the machine each holds. */
  readonly holdRows = new Map<string, string>();
  /** Units at each machine that arrived and have not left: machine → unit → job. */
  private held = new Map<string, Map<string, string>>();
  /** Jobs sent and taken, by machine: job → the row that sent it, kept while the machine holds the job's units. */
  private sentJobs = new Map<string, Map<string, string>>();
  /** Jobs whose units left each machine since its last snapshot: they ended, a snapshot without them lost nothing. */
  private endedJobs = new Map<string, Set<string>>();
  private openRows = new Map<string, HandoffRow>();
  private closedRows = new Map<string, HandoffRow>();
  readonly alarms = new Map<string, AlarmTrack>();
  /** Finished records that came before their row: machine/unit → job body. */
  private earlyFinishes = new Map<string, Record<string, any>>();
  /** Open machine-command rows → the machine each commands. */
  private openCommands = new Map<string, string>();
  /** Accepted dispatch command ids → their row, so a later failure finds the row. */
  private dispatches = new Map<string, string>();
  private endedCommands = new Set<string>();
  readonly links = new Map<string, LinkTrack>();
  /** Open machine-request rows by row id. */
  readonly requests = new Map<string, RequestTrack>();
  /** Messages already shown to a person as contract violations. */
  private violations = new Set<string>();
  /** Open machine-watch rows and the machines they read (watch/). */
  watches = new WatchBook();
  /** Fields the codec's events carry beyond the line protocol's, which watches may name. */
  watchVocabulary: CodecVocabulary = {};
  /** Reducers the deployment registered by name, which watches may name. */
  reducers: Readonly<Record<string, NamedReducer>> = {};
  /** Learned addresses, both ways: station → address and address → station. */
  private addressOfStation = new Map<string, string>();
  private stationOfAddress = new Map<string, string>();
  /** Contested claims already raised as registration rows, `${address}>${station}` → the row. */
  private claims = new Map<string, string | null>();
  /** Contested claims heard from the machines themselves, `${address}>${station}`. */
  private heard = new Set<string>();
  /** Addresses heard that claim no station, logged once each. */
  private strangers = new Set<string>();

  index(row: HandoffRow): void {
    if (this.closedRows.has(row.id)) return;
    const existing = this.openRows.get(row.id);
    // An event may carry metadata older than what the gateway already wrote: keep both traces.
    this.openRows.set(row.id, existing
      ? {
        ...row, dispatch: existing.dispatch, trace: mergeTrace(row.trace, existing.trace), arrivals: existing.arrivals,
        dueAt: existing.dueAt, noted: existing.noted ?? row.noted, awaitingReady: existing.awaitingReady, readyEarly: existing.readyEarly, claiming: existing.claiming,
      }
      : row);
  }

  get(id: string): HandoffRow | undefined {
    return this.openRows.get(id);
  }

  /** A row that ended, while the gateway still remembers it. */
  closedRow(id: string): HandoffRow | undefined {
    return this.closedRows.get(id);
  }

  close(id: string, ended: RowEnd = ROW_END.RESOLVED): HandoffRow | undefined {
    const row = this.openRows.get(id);
    if (!row) return undefined;
    this.openRows.delete(id);
    row.ended = ended;
    this.keepClosed(row);
    return row;
  }

  /** A row that ended before this gateway led the line, read back from Long Tail; an open row is left alone. */
  restoreClosed(row: HandoffRow): void {
    if (this.openRows.has(row.id) || this.closedRows.has(row.id)) return;
    this.keepClosed(row);
  }

  private keepClosed(row: HandoffRow): void {
    this.closedRows.set(row.id, row);
    if (this.closedRows.size > CLOSED_LIMIT) {
      const oldest = this.closedRows.keys().next().value;
      if (oldest) this.closedRows.delete(oldest);
    }
  }

  isClosed(id: string): boolean {
    return this.closedRows.has(id);
  }

  open(): HandoffRow[] {
    return [...this.openRows.values()];
  }

  /** The open handoff carrying this unit that `pred` picks (latest attempt first). */
  openFor(unitId: string, pred: (r: HandoffRow) => boolean): HandoffRow | undefined {
    return this.open().filter((r) => carries(r, unitId) && pred(r)).sort((a, b) => b.attempt - a.attempt)[0];
  }

  closedFor(unitId: string, pred: (r: HandoffRow) => boolean): HandoffRow | undefined {
    return [...this.closedRows.values()].find((r) => carries(r, unitId) && pred(r));
  }

  hold(machineId: string, unitId: string, jobId: string): void {
    if (!this.held.has(machineId)) this.held.set(machineId, new Map());
    this.held.get(machineId)!.set(unitId, jobId);
  }

  /** `reported`: the job the machine named, for a unit this gateway never saw arrive (one sent before it led the line). */
  letGo(machineId: string, unitId: string, reported?: string): void {
    const units = this.held.get(machineId);
    const jobId = units?.get(unitId) ?? (this.sentJobs.get(machineId)?.has(reported ?? '') ? reported : undefined);
    units?.delete(unitId);
    if (jobId === undefined || [...(units?.values() ?? [])].includes(jobId)) return;
    this.sentJobs.get(machineId)?.delete(jobId);
    if (!this.endedJobs.has(machineId)) this.endedJobs.set(machineId, new Set());
    this.endedJobs.get(machineId)!.add(jobId);
  }

  /** A job the machine took, remembered by its row while the machine holds the job's units. */
  rememberSent(machineId: string, jobId: string, rowId: string): void {
    if (!this.sentJobs.has(machineId)) this.sentJobs.set(machineId, new Map());
    this.sentJobs.get(machineId)!.set(jobId, rowId);
  }

  /**
   * After a restart, the jobs the machine lost: those its units are held under
   * or its last snapshot listed, that the new snapshot lacks and no open row
   * will send again. `resend` names the rows remembered for them; `unknown`
   * the jobs nothing is remembered for.
   */
  lostAfterReboot(machineId: string, listed: Set<string>): { resend: { jobId: string; row: HandoffRow }[]; unknown: string[] } {
    const link = this.links.get(machineId);
    const before = new Set<string>(this.heldAt(machineId));
    for (const job of link?.jobs ?? []) if (typeof (job as any)?.jobId === 'string') before.add((job as any).jobId);
    const ended = this.endedJobs.get(machineId) ?? new Set<string>();
    const sendsAgain = new Set<string>();
    for (const row of this.openRows.values()) {
      if (row.toMachine === machineId) for (const job of dispatchJobs(row.jobId, row.units, this.unitsPerDispatch)) sendsAgain.add(job.jobId);
    }
    const resend: { jobId: string; row: HandoffRow }[] = [];
    const unknown: string[] = [];
    for (const jobId of before) {
      if (listed.has(jobId) || ended.has(jobId) || sendsAgain.has(jobId)) continue;
      const row = this.closedRows.get(this.sentJobs.get(machineId)?.get(jobId) ?? '');
      if (row) resend.push({ jobId, row });
      else unknown.push(jobId);
    }
    return { resend, unknown };
  }

  /** The job a unit arrived under at `machineId`, while it is still there. */
  heldJob(machineId: string, unitId: string): string | undefined {
    return this.held.get(machineId)?.get(unitId);
  }

  heldAt(machineId: string): string[] {
    return [...(this.held.get(machineId)?.values() ?? [])];
  }

  heldUnitsAt(machineId: string): HeldUnit[] {
    return [...(this.held.get(machineId)?.entries() ?? [])].map(([unitId, jobId]) => ({ unitId, jobId }));
  }

  /** Keep only units whose job the machine still lists (its snapshot); a job it no longer lists is over. */
  keepHeld(machineId: string, jobIds: Set<string>): void {
    this.endedJobs.delete(machineId);
    const units = this.held.get(machineId);
    if (!units) return;
    for (const [unitId, jobId] of units) {
      if (jobIds.has(jobId)) continue;
      units.delete(unitId);
      this.sentJobs.get(machineId)?.delete(jobId);
    }
  }

  /** Keep a sender's finished record until its row is known, so an arrival cannot close the row without it. */
  rememberFinish(machineId: string, unitId: string, body: Record<string, any>): void {
    this.earlyFinishes.delete(`${machineId}/${unitId}`);
    this.earlyFinishes.set(`${machineId}/${unitId}`, body);
    if (this.earlyFinishes.size > CLOSED_LIMIT) {
      const oldest = this.earlyFinishes.keys().next().value;
      if (oldest) this.earlyFinishes.delete(oldest);
    }
  }

  takeFinish(machineId: string, unitId: string): Record<string, any> | undefined {
    const body = this.earlyFinishes.get(`${machineId}/${unitId}`);
    this.earlyFinishes.delete(`${machineId}/${unitId}`);
    return body;
  }

  rememberDispatch(cmdId: string, rowId: string): void {
    this.dispatches.set(cmdId, rowId);
    if (this.dispatches.size > CLOSED_LIMIT) {
      const oldest = this.dispatches.keys().next().value;
      if (oldest) this.dispatches.delete(oldest);
    }
  }

  /** The row a dispatch command belongs to, open or recently closed. */
  rowForDispatch(cmdId: string): HandoffRow | undefined {
    const rowId = this.dispatches.get(cmdId);
    return rowId ? this.openRows.get(rowId) ?? this.closedRows.get(rowId) : undefined;
  }

  /** Track a machine-command row; false when it is already tracked or has ended. */
  trackCommand(id: string, machineId = ''): boolean {
    if (this.openCommands.has(id) || this.endedCommands.has(id)) return false;
    this.openCommands.set(id, machineId);
    return true;
  }

  /** Open machine-command rows for one machine. */
  openCommandsFor(machineId: string): number {
    return [...this.openCommands.values()].filter((m) => m === machineId).length;
  }

  endCommand(id: string): void {
    this.openCommands.delete(id);
    this.endedCommands.add(id);
    if (this.endedCommands.size > CLOSED_LIMIT) {
      const oldest = this.endedCommands.values().next().value;
      if (oldest) this.endedCommands.delete(oldest);
    }
  }

  /** Bind a station to an address, replacing whatever either was bound to before. */
  bindAddress(machineId: string, address: string): void {
    const before = this.addressOfStation.get(machineId);
    if (before) this.stationOfAddress.delete(before);
    const other = this.stationOfAddress.get(address);
    if (other) this.addressOfStation.delete(other);
    this.addressOfStation.set(machineId, address);
    this.stationOfAddress.set(address, machineId);
  }

  learnedAddress(machineId: string): string | undefined {
    return this.addressOfStation.get(machineId);
  }

  stationAt(address: string): string | undefined {
    return this.stationOfAddress.get(address);
  }

  claimRaised(address: string, machineId: string): boolean {
    return this.claims.has(`${address}>${machineId}`);
  }

  raiseClaim(address: string, machineId: string, rowId?: string): void {
    this.claims.set(`${address}>${machineId}`, rowId ?? this.claims.get(`${address}>${machineId}`) ?? null);
  }

  /** The contested claims waiting for a person, with the rows that ask. */
  contested(): ContestedClaimView[] {
    return [...this.claims.entries()].map(([key, rowId]) => {
      const [address, station] = key.split('>');
      return { address, station, rowId: rowId ?? '' };
    });
  }

  settleClaim(address: string, machineId: string): void {
    this.claims.delete(`${address}>${machineId}`);
  }

  hearClaim(address: string, machineId: string): void {
    this.heard.add(`${address}>${machineId}`);
    if (this.heard.size > CLOSED_LIMIT) this.heard.delete(this.heard.values().next().value!);
  }

  claimHeard(address: string, machineId: string): boolean {
    return this.heard.has(`${address}>${machineId}`);
  }

  /** True the first time an address that claims no station is heard. */
  firstHeardStranger(address: string): boolean {
    if (this.strangers.has(address)) return false;
    this.strangers.add(address);
    if (this.strangers.size > CLOSED_LIMIT) this.strangers.delete(this.strangers.values().next().value!);
    return true;
  }

  violationRaised(key: string): boolean {
    return this.violations.has(key);
  }

  raiseViolation(key: string): void {
    this.violations.add(key);
    if (this.violations.size > CLOSED_LIMIT) {
      const oldest = this.violations.values().next().value;
      if (oldest) this.violations.delete(oldest);
    }
  }

  link(machineId: string, now = Date.now()): LinkTrack {
    let link = this.links.get(machineId);
    if (!link) {
      link = { online: true, since: now, lastSeen: now };
      this.links.set(machineId, link);
    }
    return link;
  }

  /** Whether an open machine-hold row holds the machine. */
  isHeld(machineId: string): boolean {
    return [...this.holdRows.values()].includes(machineId);
  }

  alarmKey(machineId: string, alarmId: string): string {
    return `${machineId}/${alarmId}`;
  }

  /** The line as this gateway sees it (project.ts). */
  project(line: LineDef): LineView {
    return projectLine(this, line);
  }

  /** A copy a dry run may change without touching the line. */
  clone(): GatewayState {
    const copy = new GatewayState();
    Object.assign(copy, {
      unitsPerDispatch: this.unitsPerDispatch, dispatchOnArrival: this.dispatchOnArrival, controlOps: this.controlOps, readyPaced: this.readyPaced, rowOps: this.rowOps, opArgs: this.opArgs, settleMs: this.settleMs, oneWayOps: this.oneWayOps, lifecycle: this.lifecycle,
      retainedAlarms: this.retainedAlarms, finishedHandsOff: this.finishedHandsOff, alarmIds: this.alarmIds, readingRetained: this.readingRetained, takenAt: this.takenAt, progressStep: this.progressStep, holdDispatch: this.holdDispatch,
      watches: this.watches.clone(), watchVocabulary: this.watchVocabulary, reducers: this.reducers,
    });
    copyInto(this.held, copy.held, (units) => new Map(units));
    copyInto(this.sentJobs, copy.sentJobs, (jobs) => new Map(jobs));
    copyInto(this.endedJobs, copy.endedJobs, (jobs) => new Set(jobs));
    copyInto(this.openRows, copy.openRows, (row) => ({ ...row, units: [...row.units], ...(row.noted ? { noted: [...row.noted] } : {}) }));
    copyInto(this.closedRows, copy.closedRows, (row) => ({ ...row }));
    copyInto(this.alarms, copy.alarms, (track) => ({ ...track, ...(track.noted ? { noted: [...track.noted] } : {}) }));
    copyInto(this.earlyFinishes, copy.earlyFinishes);
    copyInto(this.openCommands, copy.openCommands);
    copyInto(this.dispatches, copy.dispatches);
    copyInto(this.links, copy.links, (link) => ({ ...link }));
    copyInto(this.requests, copy.requests, (track) => ({ ...track }));
    copyInto(this.holdRows, copy.holdRows);
    copyInto(this.readyRows, copy.readyRows);
    copyInto(this.readySpent, copy.readySpent, (spent) => ({ ...spent }));
    for (const m of this.readyCreating) copy.readyCreating.add(m);
    copyInto(this.addressOfStation, copy.addressOfStation);
    copyInto(this.stationOfAddress, copy.stationOfAddress);
    copyInto(this.claims, copy.claims);
    for (const id of this.endedCommands) copy.endedCommands.add(id);
    for (const key of this.violations) copy.violations.add(key);
    for (const key of this.heard) copy.heard.add(key);
    for (const key of this.strangers) copy.strangers.add(key);
    return copy;
  }
}

function carries(row: HandoffRow, unitId: string): boolean {
  return row.units.some((u) => u.unitId === unitId);
}
