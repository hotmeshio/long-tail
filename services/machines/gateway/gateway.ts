/**
 * The machine gateway: the seam between machines and escalation rows. It
 * reads escalation events (a new handoff row means "dispatch"), reads every
 * machine message on the line (a receipt means "resolve"), and performs the
 * verbs a person would, as the machine. Neither side knows about the other.
 * Every message read or sent is recorded on the wire (wire.ts).
 */

import { standardRows, type HandoffRowAdapter } from '../rows';
import { DECISION, ROW_TYPE, rowFleetId } from '../contracts';
import type { Action } from './actions';
import { alarmsClearedMeanwhile, arrivalsOnRows, notesOnRows, restoreAddresses, restoreLineRows, restoreRequests, restoreSentJobs } from './reconcile';
import { MemoryAddressBook, type AddressBook } from './address-book';
import { admitSender, holdArrival, holdViolation, isArrival, isUnreadableArrival, type AdmissionContext, type Applied } from './admission';
import { PACE_BY, machineRole, type LineDef } from '../../../lib/machines/line';
import { DISPATCH_ON, MESSAGE_KIND, OP, alarmIdsOf, declaredControlOps, declaredRowOps, rowOpArgs, rowOpSettleMs, genericCodec, lineFilter, oneWayOps, type Envelope, type Inspection, type LineCodec, type ParsedTopic } from '../../../lib/machines/protocol';
import { DISPOSITION, type Disposition, type EscalationEvent, type EscalationFeed, type InboundMessage, type MachineBus } from '../../../lib/machines/transport';
import { publishMachineWireEvent } from '../../../lib/events/publish';
import type { InspectResult } from '../../../types/machines-view';
import { ReplyWaiter } from './reply-waiter';
import type { LineEscalations } from './escalations';
import { Executor } from './executor';
import { GatewayStopped } from './dispatcher';
import { dryRun } from './inspect';
import { GATEWAY_LOG, consoleLog, type GatewayLog } from './log';
import { concernsLine, planEscalationEvent, statusFits } from './plan-escalation';
import { planPacing } from './pacing';
import { planMachineMessage } from './plan-machine';
import { GatewayState } from './state';
import { ReceiptBatcher } from './receipts';
import { MAX_DELIVERIES, WireRecorder, eventOf, type WireSink } from './wire';
import { WireWindow } from './wire-window';
import { NO_WORKFLOWS, type LineWorkflows } from './workflows';
import { planWatchDeadlines, type NamedReducer } from './watch';
import { DEFAULT_HANDLER_TIMEOUT_MS, type MachineHandler } from './handlers';
import { lastItemAggregate, watchSpecOf } from './watch/spec-of';

export interface GatewaySettings {
  topicRoot: string;
  replyTimeoutMs: number;
  dispatchAttempts: number;
  offlineDebounceMs: number;
  /** How long a dispatch stays valid at the machine (expiresAt). */
  dispatchTtlMs: number;
  /** A connected machine silent this long gets a quiet row; 0 turns the check off. */
  quietMs: number;
  /** How long confirmed message ids gather before a receipt goes out (codecs with receipts). */
  receiptDelayMs?: number;
  /** Note each job's start, progress steps and pauses on the row that holds it; off unless set. */
  lifecycle?: boolean;
  /** With lifecycle notes, progress is noted each time it crosses this many percent; 0 notes none. */
  progressStep?: number;
  /** Record telemetry messages on the wire too; off unless set. */
  wireTelemetry?: boolean;
  /** How many of the latest wire events the gateway keeps for reading over HTTP; 500 by default. */
  wireWindow?: number;
  /** How long a handler may run before its message parks; 5 s by default. */
  handlerTimeoutMs?: number;
  /** How long stop() waits to settle before it closes the sessions regardless; 5 s by default. */
  stopGraceMs?: number;
}

const DEFAULT_STOP_GRACE_MS = 5_000;

/** Wait for `work` or `ms`, whichever ends first. */
async function within(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([work.catch(() => undefined), new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })]);
  clearTimeout(timer);
}

export interface GatewayDeps {
  bus: MachineBus;
  feed: EscalationFeed;
  lt: LineEscalations;
  line: LineDef;
  settings: GatewaySettings;
  log?: GatewayLog;
  /** Reads a host's rows into handoffs; the standard handoff facets by default. */
  rows?: HandoffRowAdapter;
  /** The machines' wire protocol; the line protocol under `settings.topicRoot` by default. */
  codec?: LineCodec;
  /** Where a line that learns addresses keeps them; in memory by default. */
  addresses?: AddressBook;
  /** Where wire records go; Long Tail's events by default. */
  wire?: WireSink;
  /** Starts the workflow a parked request or notice names; without one, such a start is refused and logged. */
  workflows?: LineWorkflows;
  /** Reducers a watch may name, registered by the deployment. */
  reducers?: Readonly<Record<string, NamedReducer>>;
  /** Handlers a request or notice may name, registered by the deployment; without one, every message parks. */
  handlers?: Readonly<Record<string, MachineHandler>>;
}

export class MachineGateway {
  readonly state = new GatewayState();
  private readonly rows: HandoffRowAdapter;
  private readonly codec: LineCodec;
  private readonly executor: Executor;
  private readonly receipts: ReceiptBatcher;
  private readonly log: GatewayLog;
  private readonly addresses: AddressBook;
  private readonly admission: AdmissionContext;
  private readonly wire: WireRecorder;
  /** The line's last wire events, newest first on read. */
  readonly window: WireWindow;
  private quietTimer?: NodeJS.Timeout;
  private watchTimer?: NodeJS.Timeout;

  constructor(private readonly deps: GatewayDeps) {
    this.log = deps.log ?? consoleLog;
    this.rows = deps.rows ?? standardRows;
    this.codec = deps.codec ?? genericCodec({ root: deps.settings.topicRoot, line: deps.line });
    this.state.unitsPerDispatch = this.codec.unitsPerDispatch;
    this.state.dispatchOnArrival = this.codec.dispatchOn === DISPATCH_ON.ARRIVAL;
    this.state.readyPaced = new Map(deps.line.machines.filter((m) => m.paceBy === PACE_BY.READY).map((m) => [m.machineId, machineRole(m)]));
    this.state.controlOps = declaredControlOps(this.codec);
    this.state.rowOps = declaredRowOps(this.codec);
    this.state.opArgs = rowOpArgs(this.codec);
    this.state.settleMs = rowOpSettleMs(this.codec);
    this.state.oneWayOps = oneWayOps(this.codec);
    this.state.lifecycle = deps.settings.lifecycle === true;
    this.state.retainedAlarms = this.codec.retainedAlarms === true;
    this.state.finishedHandsOff = this.codec.finishedHandsOff !== false;
    this.state.alarmIds = alarmIdsOf(this.codec);
    this.state.progressStep = deps.settings.progressStep ?? this.state.progressStep;
    this.state.watchVocabulary = this.codec.vocabulary ?? {};
    this.state.reducers = deps.reducers ?? {};
    this.addresses = deps.addresses ?? new MemoryAddressBook();
    this.window = new WireWindow(deps.settings.wireWindow);
    const sink = deps.wire ?? publishMachineWireEvent;
    this.wire = new WireRecorder(deps.line, (event) => { this.window.push(event); sink(event); }, { telemetry: deps.settings.wireTelemetry === true });
    this.executor = new Executor({
      addresses: this.addresses, wire: this.wire,
      bus: deps.bus, lt: deps.lt, replies: new ReplyWaiter(), state: this.state, line: deps.line,
      codec: this.codec, replyTimeoutMs: deps.settings.replyTimeoutMs,
      dispatchAttempts: deps.settings.dispatchAttempts, offlineDebounceMs: deps.settings.offlineDebounceMs, log: this.log,
      workflows: deps.workflows ?? NO_WORKFLOWS,
      handlers: deps.handlers ?? {}, handlerTimeoutMs: deps.settings.handlerTimeoutMs ?? DEFAULT_HANDLER_TIMEOUT_MS,
    });
    this.admission = { state: this.state, line: deps.line, executor: this.executor, log: this.log, pace: () => this.pace(), openRows: (q) => deps.lt.listOpen(q) };
    this.receipts = new ReceiptBatcher({ bus: deps.bus, codec: this.codec, delayMs: deps.settings.receiptDelayMs ?? DEFAULT_RECEIPT_DELAY_MS, log: this.log, wire: this.wire });
  }

  async start(): Promise<void> {
    await this.deps.bus.connect();
    await this.deps.feed.connect();
    this.state.takenAt = Date.now();
    // Listen before reading back, and hold what arrives until the read is done, so a row created meanwhile is not missed.
    let reconciled!: () => void;
    let readBack: Promise<void> | null = new Promise<void>((resolve) => { reconciled = resolve; });
    await this.deps.feed.consume((event) => (readBack ? readBack.then(() => this.onEscalation(event)) : this.onEscalation(event)));
    try {
      await this.reconcile();
    } finally {
      readBack = null;
      reconciled();
    }
    await this.deps.bus.consume((msg) => this.onMachine(msg));
    if (this.codec.snapshotOnStart) await this.askEveryMachine();
    const { quietMs } = this.deps.settings;
    if (quietMs > 0) {
      const machines = this.deps.line.machines.map((m) => m.machineId);
      this.quietTimer = setInterval(() => this.executor.checkQuiet(machines, quietMs), Math.max(10, Math.floor(quietMs / 4)));
    }
    this.watchTimer = setInterval(() => void this.sweepWatches(), WATCH_SWEEP_MS);
    this.log.info(GATEWAY_LOG.STARTED, { site: this.deps.line.siteId, line: this.deps.line.lineId });
  }

  /**
   * Hand the line over cleanly: nothing new is raised or sent, a message
   * still being handled is nak'd for the next leader if it would make a row,
   * receipts for what was applied go out, then the sessions close. A broker
   * or database out of reach would hold the settling forever, so after the
   * grace the sessions close regardless; receipts not sent are delivered again.
   */
  async stop(): Promise<void> {
    if (this.quietTimer) clearInterval(this.quietTimer);
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.executor.stop();
    const graceMs = this.deps.settings.stopGraceMs ?? DEFAULT_STOP_GRACE_MS;
    await within(this.settle(), graceMs);
    // Closing ends whatever settling is still waiting on the broker.
    await within(Promise.all([this.deps.feed.close(), this.deps.bus.close()]), graceMs);
  }

  private async settle(): Promise<void> {
    await this.deps.feed.unsubscribe();
    await this.deps.bus.unsubscribe();
    await this.executor.idle();
    await this.receipts.flush();
  }

  /** Machines that report only changes are asked for their full state once the gateway listens. */
  private async askEveryMachine(): Promise<void> {
    const at = Date.now();
    await this.executor.apply(this.deps.line.machines.map((m): Action => ({
      kind: 'command', machineId: m.machineId, op: OP.SNAPSHOT, cmdId: `${m.machineId}:takeover:${at}`, args: {},
    })));
  }

  /** Resolves when no dispatch is in flight (tests). */
  idle(): Promise<void> {
    return this.executor.idle();
  }

  /** A dry run of one message on a copy of the state: nothing is applied (inspect.ts). */
  inspect(msg: Pick<InboundMessage, 'topic' | 'payload' | 'retained'>): InspectResult {
    return dryRun({ state: this.state, line: this.deps.line, codec: this.codec, dispatchTtlMs: this.deps.settings.dispatchTtlMs }, { ...msg, deliveries: 1 });
  }

  /**
   * On taking the line: open handoff and command rows (a dispatch or command
   * interrupted by a restart is sent again with the same cmdId), the gateway's
   * own alarm, offline and quiet rows, then the machines' retained state to
   * catch what changed while no gateway was listening.
   */
  private async reconcile(): Promise<void> {
    // Handoffs wait until the whole line is read back, so pacing sees every job before it sends one.
    this.state.holdDispatch = true;
    try {
      const addresses = await restoreAddresses(this.state, this.addresses, this.deps.line);
      const handoffs = await this.reconcileHandoffs();
      const sent = await restoreSentJobs(this.state, this.deps.lt, this.deps.line, this.rows);
      await this.executor.apply(await arrivalsOnRows(this.state, this.deps.lt, this.deps.settings.dispatchTtlMs));
      await notesOnRows(this.state, this.deps.lt);
      const commands = await this.reconcileCommands();
      const watches = await this.reconcileWatches();
      const requests = await restoreRequests(this.state, this.deps.lt, this.deps.line);
      await this.executor.apply(requests.actions);
      const restored = await restoreLineRows(this.state, this.deps.lt, this.deps.line);
      await this.resync();
      this.log.info(GATEWAY_LOG.RECONCILED, { handoffs, sent, commands, watches, requests: requests.open, addresses, ...restored });
    } finally {
      this.state.holdDispatch = false;
    }
    await this.pace();
  }

  /** Resolve the watches whose `after` has come. */
  private async sweepWatches(): Promise<void> {
    try {
      await this.executor.apply(planWatchDeadlines(this.state));
    } catch (err: any) {
      if (!(err instanceof GatewayStopped)) this.log.error(GATEWAY_LOG.VERB_FAILED, { event: 'watch-deadline', error: err.message });
    }
  }

  /** The keys a watched row holds and the running values its newest item carries. */
  private async preloadWatch(id: string): Promise<void> {
    const items = await this.deps.lt.items(id);
    this.state.watches.preload(id, items.map((i) => i.itemKey), lastItemAggregate(items));
  }

  /** Open watches, with the keys they hold, so each keeps its count and is not seeded twice. */
  private async reconcileWatches(): Promise<number> {
    let watches = 0;
    const { siteId, lineId } = this.deps.line;
    for (const data of await this.deps.lt.listOpen({ type: ROW_TYPE.MACHINE_WATCH, include: 'envelope' })) {
      if (data.metadata?.siteId !== siteId || rowFleetId(data.metadata) !== lineId) continue;
      await this.preloadWatch(data.id);
      const event: EscalationEvent = { type: 'reconcile', escalationId: data.id, role: data.role, verb: 'created', data };
      await this.executor.apply(planEscalationEvent(this.state, this.deps.line, event, this.deps.settings.dispatchTtlMs, this.rows));
      if (this.state.watches.get(data.id)) watches++;
    }
    return watches;
  }

  /** Send waiting handoffs to machines that have room (pacing.ts). */
  private async pace(): Promise<void> {
    await this.executor.apply(planPacing(this.state, this.deps.line, this.deps.settings.dispatchTtlMs));
  }

  private async reconcileCommands(): Promise<number> {
    let commands = 0;
    for (const data of await this.deps.lt.listOpen({ type: ROW_TYPE.MACHINE_COMMAND })) {
      const event: EscalationEvent = { type: 'reconcile', escalationId: data.id, role: data.role, verb: 'created', data };
      const actions = planEscalationEvent(this.state, this.deps.line, event, this.deps.settings.dispatchTtlMs, this.rows);
      if (actions.length) commands++;
      await this.executor.apply(actions);
    }
    return commands;
  }

  private async reconcileHandoffs(): Promise<number> {
    let handoffs = 0;
    for (const query of this.rows.openRows(this.deps.line)) {
      for (const data of await this.deps.lt.listOpen({ ...query, include: 'envelope' })) {
        if (watchSpecOf(data)) await this.preloadWatch(data.id);
        const event: EscalationEvent = { type: 'reconcile', escalationId: data.id, role: data.role, verb: 'created', data };
        const actions = planEscalationEvent(this.state, this.deps.line, event, this.deps.settings.dispatchTtlMs, this.rows);
        if (this.state.get(data.id)) handoffs++;
        await this.executor.apply(actions);
      }
    }
    return handoffs;
  }

  private async resync(): Promise<void> {
    const { line } = this.deps;
    const active = new Set<string>();
    this.state.readingRetained = true;
    try {
      for (const read of await this.deps.bus.retained(lineFilter(this.codec.root, line.siteId, line.lineId))) {
        const msg = { ...read, retained: true };
        for (const raw of this.decode(msg)) {
          if (!raw.parsed) continue;
          const admitted = await admitSender(this.admission, msg.topic, raw);
          if (!('seen' in admitted)) {
            this.wire.inbound(msg, raw, admitted, 1, admitted.sender);
            continue;
          }
          const { seen } = admitted;
          if (seen.parsed!.kind === MESSAGE_KIND.ALARM && seen.body?.body?.active) active.add(this.state.alarmKey(seen.parsed!.ident.machineId, seen.parsed!.key!));
          const applied = await this.applyMachine(msg.topic, seen);
          this.wire.inbound(msg, seen, { ...applied, actions: [...admitted.actions, ...applied.actions] }, 1);
        }
      }
    } finally {
      this.state.readingRetained = false;
    }
    if (!this.state.retainedAlarms) return;
    for (const gone of alarmsClearedMeanwhile(this.state, active)) {
      this.state.alarms.delete(gone.key);
      await this.executor.apply([{ kind: 'resolve', rowId: gone.rowId, payload: { decision: DECISION.CLEARED, note: `cleared at ${gone.machineId} while the gateway was away` } }]);
    }
  }

  private async onEscalation(event: EscalationEvent): Promise<Disposition> {
    try {
      const verified = await this.verify(event);
      if (verified) await this.executor.apply(planEscalationEvent(this.state, this.deps.line, verified, this.deps.settings.dispatchTtlMs, this.rows));
      await this.pace();
      return DISPOSITION.ACK;
    } catch (err: any) {
      if (!(err instanceof GatewayStopped)) this.log.error(GATEWAY_LOG.VERB_FAILED, { event: event.type, error: err.message });
      return DISPOSITION.NAK;
    }
  }

  /**
   * An event only says which row to look at. The row is read back as the
   * controller, so a row on a role the line does not hold, or an event that
   * disagrees with the stored row, does nothing.
   */
  private async verify(event: EscalationEvent): Promise<EscalationEvent | null> {
    if (!concernsLine(this.state, this.deps.line, event, this.rows)) return null;
    const row = await this.deps.lt.get(event.escalationId);
    if (!row || !statusFits(event.verb, row.status)) return null;
    return { ...event, role: row.role, data: row };
  }

  private async onMachine(msg: InboundMessage): Promise<Disposition> {
    const decoded = this.decode(msg);
    const acted: Inspection[] = [];
    let outcome: Disposition = DISPOSITION.TERM;
    let failed = false;
    let lastWait: { seen: Inspection; waitingFor?: string } | undefined;
    for (const raw of decoded) {
      if (!raw.parsed) continue;
      const admitted = await admitSender(this.admission, msg.topic, raw);
      if (!('seen' in admitted)) {
        failed ||= admitted.failed;
        outcome = worse(outcome, admitted.disposition);
        this.wire.inbound(msg, raw, admitted, msg.deliveries, admitted.sender);
        continue;
      }
      const { seen } = admitted;
      acted.push(seen);
      if (seen.violations.length && msg.deliveries === 1) {
        this.log.warn(GATEWAY_LOG.CONTRACT_VIOLATION, { topic: msg.topic, violations: seen.violations });
      }
      let applied = seen.violations.length && this.codec.strict
        ? await holdViolation(this.admission, msg, seen)
        : await this.applyMachine(msg.topic, seen);
      // An arrival still waiting for its row after every delivery is shown to a person instead; one that read no id at once.
      const waited = msg.deliveries >= MAX_DELIVERIES || isUnreadableArrival(seen);
      if (applied.disposition === DISPOSITION.NAK && !applied.failed && waited && isArrival(seen)) {
        applied = await holdArrival(this.admission, msg, seen);
      }
      failed ||= applied.failed;
      outcome = worse(outcome, applied.disposition);
      if (applied.disposition === DISPOSITION.NAK && !applied.failed) lastWait = { seen, waitingFor: applied.waitingFor };
      this.wire.inbound(msg, seen, { ...applied, actions: [...admitted.actions, ...applied.actions] }, msg.deliveries);
    }
    // No row has claimed it after this many tries, so it is not racing its row: stop. A failed verb always retries.
    if (outcome === DISPOSITION.NAK && !failed && msg.deliveries >= MAX_DELIVERIES) {
      this.log.warn(GATEWAY_LOG.UNMATCHED, { topic: msg.topic, deliveries: msg.deliveries, ...(lastWait ? unmatchedContext(lastWait.seen, lastWait.waitingFor) : {}) });
      outcome = DISPOSITION.TERM;
    }
    if (outcome !== DISPOSITION.NAK) this.confirm(acted);
    return outcome;
  }

  /** A message the codec cannot read is not retried: it is logged and has no effect. */
  private decode(msg: InboundMessage): Inspection[] {
    let decoded: Inspection[];
    try {
      decoded = this.codec.decode(msg.topic, msg.payload, msg.retained);
    } catch (err: any) {
      this.log.warn(GATEWAY_LOG.UNREADABLE, { topic: msg.topic, error: err.message });
      this.wire.unreadable(msg, err.message);
      return [];
    }
    if (!decoded.length) this.wire.unreadable(msg, 'not a machine message', 'none');
    return decoded;
  }

  /** Done with the message: confirm each id its codec asked to confirm. */
  private confirm(decoded: Inspection[]): void {
    const seen = new Set<string>();
    for (const { parsed, receiptId } of decoded) {
      if (!parsed || !receiptId || seen.has(receiptId)) continue;
      seen.add(receiptId);
      this.receipts.add(parsed.ident, receiptId);
    }
  }

  private async applyMachine(topic: string, seen: Inspection): Promise<Applied> {
    let plan: ReturnType<typeof planMachineMessage>;
    try {
      plan = planMachineMessage(this.state, seen.parsed!, seen.body, this.deps.settings.dispatchTtlMs, seen);
    } catch (err: any) {
      this.log.warn(GATEWAY_LOG.UNREADABLE, { topic, error: err.message });
      return { disposition: DISPOSITION.TERM, failed: false, actions: [{ verb: 'unreadable', detail: err.message }] };
    }
    try {
      const actions = await this.executor.apply(plan.actions);
      await this.pace();
      return { disposition: plan.disposition, failed: false, actions, ...(plan.waitingFor ? { waitingFor: plan.waitingFor } : {}) };
    } catch (err: any) {
      if (!(err instanceof GatewayStopped)) this.log.error(GATEWAY_LOG.VERB_FAILED, { topic, error: err.message });
      return { disposition: DISPOSITION.NAK, failed: true, actions: [] };
    }
  }
}

const DEFAULT_RECEIPT_DELAY_MS = 250;
/** How often watches waiting on `after` are checked. */
const WATCH_SWEEP_MS = 1_000;

/** What an unmatched message was and the row it waited for, so the log reads it after the wire window has rolled. */
function unmatchedContext(seen: Inspection, waitingFor?: string): Record<string, unknown> {
  const b: Record<string, any> = seen.body?.body ?? {};
  return {
    kind: seen.parsed?.kind, event: eventOf(seen), machineId: seen.parsed?.ident.machineId,
    unitId: b.unitId ?? null, jobId: b.jobId ?? null, carrierId: b.carrierId ?? null, ...(waitingFor ? { waitingFor } : {}),
  };
}

const RANK: Record<Disposition, number> = { [DISPOSITION.TERM]: 0, [DISPOSITION.ACK]: 1, [DISPOSITION.NAK]: 2 };

/** One wire message may decode to several; any that must be retried retries the message. */
function worse(a: Disposition, b: Disposition): Disposition {
  return RANK[b] > RANK[a] ? b : a;
}
