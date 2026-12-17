/**
 * The machine surface inside Long Tail. For each line this deployment
 * controls, one replica leads (an advisory lock), makes sure the fleet's bot
 * account exists, and runs the gateway: escalation events in, machine
 * messages in, verbs performed in process as that account. Workflows never
 * see any of it; their rows are resolved the way a form resolves them. The
 * surface also describes its lines for the dashboard: every replica lists
 * them, and the leader of a line projects it.
 */

import type { CallbackEventAdapter } from '../../lib/events/callback';
import { isDeepStrictEqual } from 'node:util';

import { learnsAddress, machineRole, routingOf, servedLine, type LineDef } from '../../lib/machines/line';
import { commandOpsOf, declaredRowOps, rowOpArgs, type FleetCodecSource, type LineCodec } from '../../lib/machines/protocol';
import { asFleet } from '../../lib/machines/fleet';
import type { InboundMessage } from '../../lib/machines/transport';
import type { InspectResult, LineSummary, LineView, WireEvent, WireWindowQuery } from '../../types/machines-view';
import { ESCALATION_FEED, MACHINE_TRANSPORT, loadMachineLineConfig, type MachineLineConfig } from './config';
import { ApiLineEscalations } from './gateway/api-escalations';
import { ApiLineWorkflows } from './gateway/api-workflows';
import { identFor } from './gateway/registration';
import { answerRefusal, type AnswerLine } from './answer-check';
import { ROW_TYPE } from './contracts';
import { registerItemCheck, unregisterItemCheck, type ItemCheck } from '../escalation/item-checks';
import { MachineGateway } from './gateway/gateway';
import { GATEWAY_LOG, composeLogs, consoleLog, eventsLog, type EventLog, type GatewayLogEvent } from './gateway/log';
import { ensureFleetAccount } from './identities';
import { LineLeadership } from './leadership';
import { DeviceBridge, HELD_LEADERSHIP, type DeviceBridgeLogEvent } from './device-bridge';
import { RegistryAddressBook } from './line-addresses';
import { createEscalationFeed, createMachineBus, defaultCodec } from './select';
import type { HandoffRowAdapter } from './rows';
import type { NamedReducer } from './gateway/watch';
import type { MachineHandler } from './gateway/handlers';

type Env = Record<string, string | undefined>;

/** A line's log: its gateway's events and its device bridge's. */
export type LineLog = EventLog<GatewayLogEvent | DeviceBridgeLogEvent>;

export interface MachineSurfaceOptions {
  lines: LineDef[];
  /** Transport settings (MACHINE_*); defaults to process.env. */
  env?: Env;
  callbacks?: CallbackEventAdapter;
  log?: LineLog;
  codec?: FleetCodecSource;
  /** A codec for one line, keyed `<siteId>/<lineId>`; every other line uses `codec`. */
  codecs?: Record<string, FleetCodecSource>;
  rows?: HandoffRowAdapter;
  /** Reducers a watch may name (watch/reducers.ts). */
  reducers?: Readonly<Record<string, NamedReducer>>;
  /** Handlers a request or notice may name (gateway/handlers.ts). */
  handlers?: Readonly<Record<string, MachineHandler>>;
}

/** The codec a line runs on: its own, the surface's, or the generic line protocol. */
export function codecFor(opts: Pick<MachineSurfaceOptions, 'codec' | 'codecs'>, config: MachineLineConfig, line: LineDef): LineCodec {
  const source = opts.codecs?.[keyOf(line.siteId, line.lineId)] ?? opts.codec;
  if (typeof source === 'function') return source(asFleet(line));
  return source ?? defaultCodec(config, line);
}

/** A message to dry-run against a line. */
export type WireProbe = Pick<InboundMessage, 'topic' | 'payload' | 'retained'>;

/** What settings and the API read of the surface. */
export interface LineSurface {
  /** Every declared line, on every replica. */
  describeLines(): LineSummary[];
  /** The line as its leader sees it; null when this replica is not leading it, or the line is not declared. */
  describeLine(siteId: string, lineId: string): LineView | null;
  /** A dry run of one message; null when this replica is not leading the line. */
  inspect(siteId: string, lineId: string, probe: WireProbe): InspectResult | null;
  /** The leader's last wire events, newest first; null when this replica is not leading the line. */
  wire(siteId: string, lineId: string, query?: WireWindowQuery): WireEvent[] | null;
  /** The declared line, or undefined. */
  findLine(siteId: string, lineId: string): LineDef | undefined;
  /** The ops a machine-command row on this line may ask for. */
  commandOps(siteId: string, lineId: string): string[];
  /** The JSON Schema each op's `args` must satisfy, for the ops that declare one. */
  commandArgs(siteId: string, lineId: string): Record<string, Record<string, unknown>>;
  /** Run a line on this replica: started, replaced when its definition changed, or unchanged. */
  declare(line: LineDef): Promise<DeclareOutcome>;
  /** Stop running a line on this replica; false when it was not running. */
  retire(siteId: string, lineId: string): Promise<boolean>;
}

/** `refreshed`: only facts changed, so the running gateway took the new definition in place. */
export type DeclareOutcome = 'started' | 'replaced' | 'refreshed' | 'unchanged' | 'stopped';

/** Inside Long Tail the gateway reads escalation events in process. */
export function surfaceConfig(env: Env): MachineLineConfig {
  const transport = env.MACHINE_TRANSPORT;
  if (transport !== MACHINE_TRANSPORT.NATS && transport !== MACHINE_TRANSPORT.MQTT) {
    throw new Error(`start({ machines }) needs MACHINE_TRANSPORT=nats or mqtt (got "${transport ?? ''}")`);
  }
  return loadMachineLineConfig({ ...env, MACHINE_ESCALATION_FEED: env.MACHINE_ESCALATION_FEED ?? ESCALATION_FEED.IN_PROCESS });
}

/** The line as every replica can describe it: its machines, roles, declared addresses and the codec's own ops. */
export function summarizeLine(line: LineDef, codec: Pick<LineCodec, 'rowOps' | 'controlOps'>): LineSummary {
  const rowOps = declaredRowOps(codec);
  const commandOps = commandOpsOf(codec);
  const opArgs = rowOpArgs(codec);
  return {
    siteId: line.siteId, lineId: line.lineId,
    machines: line.machines.map((m) => {
      const learned = learnsAddress(line, m.machineId);
      return {
        machineId: m.machineId, process: m.process, role: machineRole(m),
        address: learned ? null : m.address ?? m.machineId, addressing: learned ? 'learned' : 'declared',
        ...(rowOps.length ? { rowOps } : {}), commandOps, ...(Object.keys(opArgs).length ? { opArgs } : {}),
        ...(m.line ? { line: m.line } : {}),
      };
    }),
  };
}

class LineRun {
  private gateway?: MachineGateway;
  private bridge?: DeviceBridge;
  private leading?: Promise<void>;
  private ready = false;
  private stopped = false;
  private readonly leadership: LineLeadership;
  readonly codec: LineCodec;

  constructor(
    public line: LineDef, private readonly config: MachineLineConfig, private readonly opts: MachineSurfaceOptions, private readonly log: LineLog,
    /** The codecs of every line on this line's site, read when the gateway starts. */
    private readonly siteCodecs: () => LineCodec[] = () => [],
  ) {
    this.leadership = new LineLeadership(`lt-machine-line:${line.siteId}/${line.lineId}`);
    this.codec = codecFor(opts, config, line);
    if (this.codec.bridged?.length && !config.mqtt) {
      throw new Error(`fleet ${line.siteId}/${line.lineId} bridges devices with their own broker, so it needs MACHINE_MQTT_URL`);
    }
  }

  start(): void {
    const where = { site: this.line.siteId, line: this.line.lineId };
    this.log.info(GATEWAY_LOG.STANDBY, where);
    this.leadership.run(() => (this.leading = this.lead()), async (err) => {
      this.log.warn(GATEWAY_LOG.LEADERSHIP_LOST, { ...where, error: err.message });
      this.ready = false;
      // The connector hands off at once, never waiting on a gateway whose broker or database is out of reach.
      const gateway = this.gateway;
      this.gateway = undefined;
      await Promise.all([gateway?.stop(), this.stopBridge(true)]);
    }).catch((err) => this.log.error(GATEWAY_LOG.START_FAILED, { ...where, error: err.message }));
  }

  /** A gateway still starting finishes first, so none is left running after stop. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.ready = false;
    await this.leading?.catch(() => undefined);
    await Promise.all([this.gateway?.stop(), this.stopBridge()]);
    await this.leadership.stop();
  }

  /** The codec's devices with their own broker, bridged while this replica leads the fleet. */
  private startBridge(): void {
    const { codec, config, line } = this;
    if (!codec.bridged?.length || !config.mqtt) return;
    this.bridge = new DeviceBridge({
      site: config.mqtt,
      devices: [...codec.bridged],
      leadershipKey: `lt-machine-line:${line.siteId}/${line.lineId}`,
      clientIdPrefix: `${line.siteId}-${line.lineId}-bridge`,
      leadership: HELD_LEADERSHIP,
      log: this.log,
    });
    this.bridge.start();
  }

  /** A lost lead hands the devices to the next leader; a stop marks them down. */
  private async stopBridge(handOff = false): Promise<void> {
    const bridge = this.bridge;
    this.bridge = undefined;
    await (handOff ? bridge?.handOff() : bridge?.stop());
  }

  /** The gateway, once it leads the line. */
  leader(): MachineGateway | undefined {
    return this.ready ? this.gateway : undefined;
  }

  private async lead(): Promise<void> {
    // 1. Identity, 2. devices with their own broker, 3. gateway on the line's bus and feed, 4. reconcile and consume (gateway.start)
    const userId = await ensureFleetAccount(this.line);
    if (this.stopped) return;
    this.startBridge();
    const { config, line, codec } = this;
    const where = { site: line.siteId, line: line.lineId };
    // A wire that stops delivering ends this turn: the gateway stops, the line contends again and ensures its streams anew.
    const onLost = (reason: string) => {
      this.log.warn(GATEWAY_LOG.WIRE_LOST, { ...where, reason });
      this.leadership.relinquish(`wire lost: ${reason}`);
    };
    this.gateway = new MachineGateway({
      bus: createMachineBus(config, line, codec, undefined, this.siteCodecs(), onLost),
      codec,
      rows: this.opts.rows,
      reducers: this.opts.reducers,
      handlers: this.opts.handlers,
      feed: createEscalationFeed(config, line, this.opts.callbacks),
      lt: new ApiLineEscalations(userId),
      workflows: new ApiLineWorkflows(userId),
      addresses: new RegistryAddressBook(this.line),
      line,
      log: this.log,
      settings: {
        topicRoot: config.topicRoot, replyTimeoutMs: config.replyTimeoutMs, dispatchAttempts: config.dispatchAttempts,
        offlineDebounceMs: config.offlineDebounceMs, dispatchTtlMs: config.dispatchTtlMs, quietMs: config.quietMs,
        receiptDelayMs: config.receiptDelayMs, lifecycle: config.lifecycle, progressStep: config.progressStep, wireTelemetry: config.wireTelemetry,
        wireWindow: config.wireWindow, handlerTimeoutMs: config.handlerTimeoutMs,
      },
    });
    await this.gateway.start();
    this.ready = true;
    this.log.info(GATEWAY_LOG.LEADING, where);
  }
}

export class MachineSurface implements LineSurface {
  private readonly runs = new Map<string, LineRun>();

  private constructor(private readonly config: MachineLineConfig, private readonly opts: MachineSurfaceOptions, private readonly log: LineLog) {}

  /** Validate the configuration, then contend for every line in the background. The registry may add lines later. */
  static start(opts: MachineSurfaceOptions): MachineSurface {
    const config = surfaceConfig(opts.env ?? process.env);
    const surface = new MachineSurface(config, opts, opts.log ?? consoleLog);
    registerItemCheck(ROW_TYPE.MACHINE_REQUEST, surface.checkAnswer);
    for (const def of opts.lines) {
      const line = servedLine(def);
      if (line) surface.begin(line);
    }
    return surface;
  }

  async stop(): Promise<void> {
    unregisterItemCheck(ROW_TYPE.MACHINE_REQUEST, this.checkAnswer);
    for (const run of this.runs.values()) await run.stop();
    this.runs.clear();
  }

  /** Refuses an answer the codec of the row's line cannot send, when this replica runs that line. */
  readonly checkAnswer: ItemCheck = (row, itemKey, payload) => answerRefusal(row, itemKey, payload, (siteId, lineId) => this.answerLine(siteId, lineId));

  private answerLine(siteId: string, lineId: string): AnswerLine | undefined {
    const run = this.run(siteId, lineId);
    if (!run) return undefined;
    const leader = run.leader();
    return {
      line: run.line, codec: run.codec, ops: commandOpsOf(run.codec),
      ...(leader ? { ident: (machineId: string) => identFor(leader.state, run.line, machineId) } : {}),
    };
  }

  /** Run a declared fleet, or run it again on its new definition; a fleet with no machine in service stops. */
  async declare(def: LineDef): Promise<DeclareOutcome> {
    const current = this.run(def.siteId, def.lineId);
    const line = servedLine(def);
    if (!line) {
      if (current) {
        this.runs.delete(keyOf(def.siteId, def.lineId));
        await current.stop();
      }
      return 'stopped';
    }
    if (current && isDeepStrictEqual(current.line, line)) return 'unchanged';
    if (current && !this.codecIsMade(line) && isDeepStrictEqual(routingOf(current.line), routingOf(line))) {
      current.line = line;
      return 'refreshed';
    }
    if (current) await current.stop();
    this.begin(line);
    return current ? 'replaced' : 'started';
  }

  async retire(siteId: string, lineId: string): Promise<boolean> {
    const current = this.run(siteId, lineId);
    if (!current) return false;
    this.runs.delete(keyOf(siteId, lineId));
    await current.stop();
    return true;
  }

  describeLines(): LineSummary[] {
    return [...this.runs.values()].map((run) => summarizeLine(run.line, run.codec));
  }

  describeLine(siteId: string, lineId: string): LineView | null {
    const gateway = this.run(siteId, lineId)?.leader();
    return gateway ? gateway.state.project(this.findLine(siteId, lineId)!) : null;
  }

  inspect(siteId: string, lineId: string, probe: WireProbe): InspectResult | null {
    return this.run(siteId, lineId)?.leader()?.inspect(probe) ?? null;
  }

  wire(siteId: string, lineId: string, query: WireWindowQuery = {}): WireEvent[] | null {
    return this.run(siteId, lineId)?.leader()?.window.read(query) ?? null;
  }

  findLine(siteId: string, lineId: string): LineDef | undefined {
    return this.run(siteId, lineId)?.line;
  }

  commandOps(siteId: string, lineId: string): string[] {
    const run = this.run(siteId, lineId);
    return run ? commandOpsOf(run.codec) : [];
  }

  commandArgs(siteId: string, lineId: string): Record<string, Record<string, unknown>> {
    const run = this.run(siteId, lineId);
    return run ? rowOpArgs(run.codec) : {};
  }

  /** The codecs every line on a site runs, so one site's streams keep all their subjects. */
  codecsOnSite(siteId: string): LineCodec[] {
    return [...new Set([...this.runs.values()].filter((run) => run.line.siteId === siteId).map((run) => run.codec))];
  }

  private begin(line: LineDef): void {
    const run = new LineRun(line, this.config, this.opts, composeLogs(this.log, eventsLog(line)), () => this.codecsOnSite(line.siteId));
    this.runs.set(keyOf(line.siteId, line.lineId), run);
    run.start();
  }

  /** A codec made from the fleet may read any of its facts, so its fleet runs again on every change. */
  private codecIsMade(line: LineDef): boolean {
    return typeof (this.opts.codecs?.[keyOf(line.siteId, line.lineId)] ?? this.opts.codec) === 'function';
  }

  private run(siteId: string, lineId: string): LineRun | undefined {
    return this.runs.get(keyOf(siteId, lineId));
  }
}

function keyOf(siteId: string, lineId: string): string {
  return `${siteId}/${lineId}`;
}

