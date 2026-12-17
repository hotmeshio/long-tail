/**
 * The machine surface: a line of machines, the messages they exchange with
 * Long Tail, and the transports that carry them. Runtime values live in
 * lib/machines and services/machines.
 */

import type { LTBrokerConfig } from './broker';
import type { Delivery } from './messaging';
import type { FleetCodecSource } from '../lib/machines/protocol/codec';

/** What a consumer tells the transport about one delivered message. */
export type MachineDisposition = Delivery;

/** A machine's place on the site. Each machine is one MQTT client. */
export interface MachineIdent {
  siteId: string;
  lineId: string;
  machineId: string;
  /** The machine on the wire: its topic level and broker client id. The machine id when unset. */
  address?: string;
}

/** Every message: version, a unique id (the dedupe key), the event time, the source, the body. */
export interface Envelope<T = Record<string, any>> {
  v: string;
  id: string;
  at: string;
  /** `station`: the station the sender says it is, when its address is not the station's id. */
  source: { site: string; line: string; machine: string; station?: string };
  body: T;
}

export interface MaterialDef {
  material: string;
  lot: string;
}

export interface MeasurementDef {
  name: string;
  target: number;
  unit?: string;
  min?: number;
  max?: number;
  /** Spread of simulated readings around the target. */
  noise?: number;
}

export interface MachineDef {
  /** The role whose handoff rows this machine resolves; defaults to line-<process>. */
  role?: string;
  /** The station: the id rows, roles and routes name. */
  machineId: string;
  /**
   * The physical machine's identity on the wire (topic level, client id, certificate), when it
   * differs from the station, e.g. a permanent UUID that stays with the machine if it moves.
   */
  address?: string;
  process: string;
  description: string;
  carrier: 'bind' | 'release' | 'none';
  cycleSec: number;
  changeoverSec: number;
  progressEverySec?: number;
  /** The reason a rejected unit reports when none is given. */
  rejectReason: string;
  /** recipe id → versions the machine holds. */
  recipes: Record<string, string[]>;
  materials: MaterialDef[];
  measurements: MeasurementDef[];
  /** fault code → description. */
  faults: Record<string, string>;
  /** The software version the machine reports. */
  software?: string;
  /** Versions the line controller will dispatch to; unset allows any. */
  allowedSoftware?: string[];
  /**
   * Most jobs the machine is sent or holds at once, queued or in work. Further
   * handoffs wait in its role queue until it has room. Unset: no limit.
   */
  queueDepth?: number;
  /**
   * `ready`: the machine takes a job only after it says it is ready for one (a `ready` message, or a
   * snapshot with `ready: true`), kept as a machine-ready row; each job it accepts spends one. It is
   * sent its job on creation, on a line that dispatches on arrival too. Unset: paced by `queueDepth` alone.
   */
  paceBy?: 'ready';
  /** Refuse a handoff whose row has no artifact (url and sha256) before anything is sent. */
  requireArtifact?: boolean;
  /**
   * `false` takes the machine out of service: the gateway neither hears it nor sends it work, and
   * escalations parked for it wait on its role. It keeps its station, role and bot account.
   */
  enabled?: boolean;
  /** Anything the host records about the machine (model, nozzle, material, bay), shown and searchable. */
  attributes?: Record<string, string | number | boolean>;
  /**
   * The production line the machine serves, a topic level. The dashboard draws its site as lines of
   * fleets from these tags; a fleet whose machines name two lines appears under both.
   */
  line?: string;
}

export interface LineDef {
  /**
   * Role names: the person at line exit and the operator (default line-exit
   * and line-operator), and `receivers`, any other roles of people who take
   * units straight from a machine. Machine bots join the exit and receiver
   * roles so they can record their releases on those rows.
   */
  roles?: { exit?: string; operator?: string; quality?: string; receivers?: string[] };
  siteId: string;
  lineId: string;
  machines: MachineDef[];
  /**
   * `declared` (the default): each machine's address is its `address`, or its id.
   * `learned`: a machine with no `address` is bound to the address that first
   * claims its station, and a contested claim waits for a person to approve it.
   */
  addressing?: 'declared' | 'learned';
  /** Where the fleet stands along its line, for display: lower first. */
  stage?: number;
  /**
   * Tags every row for one of these machines carries as metadata facets, stamped from the
   * registry when the row is written and kept current on its pending rows when the machine
   * changes: `line`, `process`, or any attribute, such as `['line', 'cell', 'filament']`.
   */
  facets?: string[];
  /** Tag tuples no two machines in the fleet may share, such as `[['line', 'position']]`. */
  unique?: string[][];
}

/**
 * A fleet: the machines one gateway hears, all speaking one codec. Long Tail
 * runs one gateway per fleet, the single listener for its machines; it reads
 * every message through the codec and serves the rows a workflow parks for them.
 */
export interface FleetDef {
  siteId: string;
  /** The fleet on its site: a topic level, and the id its rows carry. */
  fleetId: string;
  machines: MachineDef[];
  /**
   * What the machines speak, or a function of the fleet that makes it, called again whenever
   * the fleet changes. The surface's `codec` when unset, else the generic line protocol.
   */
  codec?: FleetCodecSource;
  /** The people the machines hand to: the exit, the operator, quality and other receivers. */
  roles?: LineDef['roles'];
  addressing?: LineDef['addressing'];
  /**
   * Who owns the fleet after boot, over `configSource`: `true`, code (every boot writes the
   * declaration); `false`, the registry (code seeds it once, and machines join and change at
   * runtime through the API).
   */
  reset?: boolean;
  /** Where the fleet stands along its line, for display: lower first. */
  stage?: number;
  /** Tags its machines' rows carry as facets, from the registry. */
  facets?: LineDef['facets'];
  /** Tag tuples no two of its machines may share. */
  unique?: LineDef['unique'];
  /**
   * The brokers that govern the fleet: the same objects `start({ brokers })` takes, declared
   * beside the fleet they serve. Each runs as the fleet's account unless it names `executeAs`.
   */
  governors?: LTBrokerConfig[];
  /**
   * The workflow that brings a machine onto the fleet, by its registered name. The fleet's page
   * links to it on Invoke, with `siteId` and `fleetId` filled in for the fields that take them.
   */
  provision?: string;
}

export interface InboundMessage {
  topic: string;
  payload: string;
  /** The publisher's retain flag, when the transport reports it. */
  retained?: boolean;
  /** 1 on first delivery. */
  deliveries: number;
}

export interface LinkWill {
  topic: string;
  payload: string;
  retain: boolean;
}

export interface PublishOptions {
  qos: 0 | 1;
  retain?: boolean;
}

export interface LinkConnectOptions {
  clientId: string;
  will: LinkWill;
  /** Called when the transport re-establishes the session by itself (a broker restart). */
  onRestored?: () => void;
}

export interface MachineLink {
  readonly connected: boolean;
  connect(opts: LinkConnectOptions): Promise<void>;
  publish(topic: string, payload: string, opts: PublishOptions): Promise<void>;
  subscribe(filter: string, handler: (msg: InboundMessage) => void): Promise<void>;
  /** Graceful drops the will; ungraceful lets the broker publish it. */
  disconnect(graceful: boolean): Promise<void>;
}

export interface MachineBus {
  connect(): Promise<void>;
  consume(handler: (msg: InboundMessage) => Promise<MachineDisposition>): Promise<void>;
  /** Reliable delivery, so a command queues for a machine that is away. */
  publish(topic: string, payload: string, opts?: { retain?: boolean }): Promise<void>;
  retained(filter: string): Promise<InboundMessage[]>;
  /** Stop delivering messages; a message still being handled finishes. Publishing stays open until close(). */
  unsubscribe(): Promise<void>;
  close(): Promise<void>;
}

/** An escalation lifecycle event as Long Tail publishes it (lib/events/escalation-wire.ts). */
export interface EscalationEvent {
  /** e.g. system.escalation.line-trim.<id>.created */
  type: string;
  escalationId: string;
  role: string;
  verb: string;
  data: Record<string, any>;
}

export interface EscalationFeed {
  connect(): Promise<void>;
  consume(handler: (event: EscalationEvent) => Promise<MachineDisposition>): Promise<void>;
  /** Stop delivering events; an event still being handled finishes. */
  unsubscribe(): Promise<void>;
  close(): Promise<void>;
}

/** One topic copied between a device's own broker and the site's. */
export interface BridgedTopic {
  remote: string;
  local: string;
}

/** A device that hosts its own MQTT broker, carried onto the site broker by `Machines.DeviceBridge`. */
export interface BridgedDevice {
  /** Unique within the bridge; it names the device's sessions. */
  key: string;
  /** The device's own broker. */
  remote: MqttEndpoint;
  /** Device topics copied onto the site. */
  inbound: BridgedTopic[];
  /** Site topics copied to the device. */
  outbound: BridgedTopic[];
  /** The retained site topic that says whether the device is reachable. */
  presence: string;
  /** Runs each time the device's broker comes up, e.g. to ask the device for its full state. */
  onUp?: (send: (topic: string, payload: string) => Promise<void>) => Promise<void>;
}

export interface MqttEndpoint {
  /** One broker URL, or a comma-separated list of them (one per cluster node) the client fails over across. */
  url: string;
  /** 5 = MQTT 5 (the machine broker), 4 = MQTT 3.1.1. */
  protocolVersion: 4 | 5;
  /** File paths may contain {clientId}, so each machine presents its own certificate. */
  caFile?: string;
  certFile?: string;
  keyFile?: string;
  username?: string;
  password?: string;
  /** How a TLS broker's certificate is checked: `full` (the default), `chain` (signed by the CA, any host name) or `none`. */
  verifyServer?: 'full' | 'chain' | 'none';
  /** Start a fresh session on every connect; by default the session and its queued messages persist. */
  clean?: boolean;
}
