/**
 * The wire, behind one seam. A codec turns a machine's MQTT messages into
 * the line protocol's events (topics.ts, contract.ts) and the gateway's
 * commands back into MQTT messages. The gateway, the rows and the workflow
 * only ever see the line protocol. The generic codec speaks it natively; a
 * host whose machines speak another protocol supplies a codec for it.
 */

import type { BridgedDevice, FleetDef, LineDef } from '../../../types/machines';
import { CHANNEL, JOB_EVENT, type Op } from './constants';
import { inspectMessage, type Inspection } from './contract';
import { buildEnvelope, type Envelope, type MachineIdent } from './envelope';
import { declaredRowOps } from './ops';
import { MESSAGE_KIND, machineTopic } from './topics';

export interface WireMessage {
  topic: string;
  payload: string;
}

export interface MachineCommand {
  cmdId: string;
  op: string;
  args: Record<string, unknown>;
  /** How many times this gateway has sent this cmdId, this time included. */
  attempt?: number;
  /** The command may have reached the machine before: sent earlier, or its row predates this gateway's takeover. */
  retry?: boolean;
  /**
   * When the command was issued, ISO 8601: the same on every send of this `cmdId`, by this gateway or the
   * next, so a protocol that stamps a time repeats the first attempt. A dispatch or a command row takes the
   * start of its validity round; any other command the time of its first send.
   */
  issuedAt?: string;
  /** The id of the machine message this command answers, when it answers one (a machine request). */
  respondingTo?: string;
}

/** A codec's own row op, declared by name or in full. */
export interface RowOpEntry {
  op: string;
  /** The machine replies to it unless `reply: false`; a one-way op is sent once and its row resolves `sent`. */
  reply?: boolean;
  /** A JSON Schema for the op's `args`: a command row whose args fail it is refused, and the dashboard renders its fields. */
  args?: Record<string, unknown>;
  /** After a `preparing` reply, how long the row waits for the machine's final reply before it resolves with the held one. */
  settleMs?: number;
}
export type RowOp = string | RowOpEntry;

/** MQTT filters under each machine's topic, e.g. `job` or `alarm/+`. */
export interface CodecChannels {
  /** Messages the gateway acts on; kept in the durable event stream. */
  events: string[];
  /** Readings that only prove a machine is alive; read live. */
  telemetry: string[];
  /** Where a machine reads its commands; only the line controller writes them. */
  commands: string[];
}

/** Which topics a filter covers: a level left out matches any (`+`). */
export interface TopicScope {
  siteId?: string;
  lineId?: string;
  /** The machine's wire address (`MachineDef.address`, else its id). */
  address?: string;
}

/** What a fleet's machines speak: their wire, read into the line protocol's events and written from rows. */
export type FleetCodec = LineCodec;

/**
 * A codec, or how to make one from the fleet. A factory is called each time the fleet's
 * definition changes, so a codec that maps addresses to stations knows every machine.
 */
export type FleetCodecSource = LineCodec | ((fleet: FleetDef) => LineCodec);

export interface LineCodec {
  readonly root: string;
  readonly channels: CodecChannels;
  /**
   * The topic of one machine channel. Defaults to `{root}/{site}/{line}/{address}/{channel}`.
   * A layout must begin with `{root}/{site}/{line}/`, the prefix the line's subscription and
   * retained reads use; the ACL and stream subjects are built from this.
   */
  topicFor?(scope: TopicScope, channel: string): string;
  /** Most units one dispatch may carry; the gateway sends one dispatch per unit when 1. Null: any. */
  readonly unitsPerDispatch: number | null;
  /**
   * When a handoff's job goes to its receiver: as soon as the row exists (the default), or once every
   * unit has arrived there, for machines that take work only for units they have scanned in. Each
   * dispatched unit then carries the arrival event its receiver reported.
   */
  readonly dispatchOn?: DispatchOn;
  /**
   * Strict: a message with contract violations is confirmed but never acted on, and a row shows it
   * to a person. Otherwise (the default) known fields are acted on and the violations are logged.
   */
  readonly strict?: boolean;
  /**
   * The machines keep no retained state and report only what changes: the gateway asks each one for
   * a snapshot when it takes the line, so it knows every machine's job before acting on a change.
   */
  readonly snapshotOnStart?: boolean;
  /**
   * Active alarms stay retained on the broker until they clear, as in the line protocol. A takeover's
   * retained read is then every active alarm, and an alarm row whose alarm is missing from it cleared
   * while no gateway listened. Otherwise a machine's snapshot lists its active alarms, and an alarm it
   * no longer lists has cleared.
   */
  readonly retainedAlarms?: boolean;
  /**
   * Whether a machine's `finished` hands its unit on to a handoff out of the machine (the default).
   * False for machines whose next hop is not a machine handoff, such as a printer emptied by a
   * gantry need: the gateway records the finish and waits for no handoff.
   */
  readonly finishedHandsOff?: boolean;
  /**
   * What an alarm id names. `recurring` (the default): the id comes back, and each raise is told apart
   * by its `raisedAt`. `occurrence`: the id names one occurrence, so a raise for an id whose row
   * exists, open or ended, raises nothing.
   */
  readonly alarmIds?: AlarmIds;
  /**
   * The line protocol's control ops the machines have (CONTROL_OPS by default). A command row, the
   * commands route and the dashboard's control menu offer only these; any other is refused.
   */
  readonly controlOps?: readonly Op[];
  /**
   * Commands of the machines' own, beyond the line protocol's control ops, that a machine-command row
   * may ask for. Each is sent through `encode` and the row resolves with the reply. An op declared with
   * `reply: false` is sent once and its row resolves `sent`, waiting for nothing. Every name is a
   * non-empty string; the gateway refuses a codec whose entries are not (ops.ts).
   */
  readonly rowOps?: readonly RowOp[];
  /**
   * Fields this codec's events carry beyond the line protocol's, as dot paths by watch kind:
   * `{ progress: ['detail.bedC', 'detail.layer'] }`. A watch may take and aggregate them. Once a kind
   * names any path under an open field such as `detail`, a watch may name only those under it.
   */
  readonly vocabulary?: Readonly<Record<string, readonly string[]>>;
  /**
   * Machines that host their own MQTT broker. The fleet's leader carries each onto the site broker
   * (`Machines.DeviceBridge`) while it leads. Made with the codec, so a codec made from the fleet
   * follows it as machines join and leave.
   */
  readonly bridged?: readonly BridgedDevice[];
  /** One wire message as zero or more line-protocol messages; empty when the topic is not a machine's. */
  decode(topic: string, payload: string, retained?: boolean): Inspection[];
  /** The command as wire messages; none when the machines have no such command, and the gateway then sends nothing. */
  encode(ident: MachineIdent, command: MachineCommand): WireMessage[];
  /**
   * The receipt confirming messages the gateway is done with (each decoded with a `receiptId`), for
   * machines that keep an outbox until confirmed. Absent: no receipts are sent.
   */
  receipt?(ident: MachineIdent, messageIds: string[]): WireMessage[];
}

export const DISPATCH_ON = { CREATED: 'created', ARRIVAL: 'arrival' } as const;
export type DispatchOn = typeof DISPATCH_ON[keyof typeof DISPATCH_ON];

export const ALARM_IDS = { RECURRING: 'recurring', OCCURRENCE: 'occurrence' } as const;
export type AlarmIds = typeof ALARM_IDS[keyof typeof ALARM_IDS];

/** The codec's `alarmIds`, `recurring` when left out; any other value is a misconfigured codec and throws. */
export function alarmIdsOf(codec: Pick<LineCodec, 'alarmIds'>): AlarmIds {
  const value = codec.alarmIds ?? ALARM_IDS.RECURRING;
  if (!Object.values(ALARM_IDS).includes(value)) {
    throw new Error(`codec.alarmIds must be one of ${Object.values(ALARM_IDS).join(', ')}; got ${String(value)}`);
  }
  return value;
}

/** Which job event counts as the receiver's receipt. */
export const RECEIPT_FROM = { ARRIVED: 'arrived', BOUND: 'bound', STARTED: 'started' } as const;
export type ReceiptFrom = typeof RECEIPT_FROM[keyof typeof RECEIPT_FROM];

export interface GenericCodecOptions {
  root: string;
  /** Maps topic levels back to machine ids for machines whose `address` differs from their id. */
  line?: Pick<LineDef, 'machines'>;
  /** For machines that report no arrival: treat the receiver's carrier bind or job start as the receipt. */
  receiptFrom?: ReceiptFrom;
  unitsPerDispatch?: number | null;
  dispatchOn?: DispatchOn;
  /** Commands of the machines' own, sent and heard on the cmd channel beside the protocol's. */
  rowOps?: readonly RowOp[];
}

export const GENERIC_CHANNELS: CodecChannels = {
  events: [CHANNEL.PRESENCE, CHANNEL.SNAPSHOT, CHANNEL.JOB, `${CHANNEL.ALARM}/+`, CHANNEL.REPLY, `${CHANNEL.REPORT}/#`, CHANNEL.READY],
  telemetry: [CHANNEL.TELEMETRY],
  commands: [CHANNEL.CMD],
};

/**
 * The filters a line's gateway subscribes to: each machine's event and telemetry channels. The
 * command channels are left out, so the gateway never hears the commands it sends.
 */
export function inboundFilters(codec: Pick<LineCodec, 'root' | 'topicFor' | 'channels'>, siteId: string, lineId: string): string[] {
  const channels = [...codec.channels.events, ...codec.channels.telemetry];
  return [...new Set(channels.map((channel) => topicOf(codec, { siteId, lineId }, channel)))];
}

/** The topic of one machine channel under the codec's layout. */
export function topicOf(codec: Pick<LineCodec, 'root' | 'topicFor'>, scope: TopicScope, channel: string): string {
  if (codec.topicFor) return codec.topicFor(scope, channel);
  const level = (v?: string) => v ?? '+';
  return `${codec.root}/${level(scope.siteId)}/${level(scope.lineId)}/${level(scope.address)}/${channel}`;
}

/** Topic level to machine id, for the machines whose address is not their id. */
function addressMap(line?: Pick<LineDef, 'machines'>): Map<string, string> {
  return new Map((line?.machines ?? []).filter((m) => m.address && m.address !== m.machineId).map((m) => [m.address!, m.machineId]));
}

/** The inspection with the topic's address read back as the machine id; an unknown address keeps the station its message claims. */
function atMachine(seen: Inspection, ids: Map<string, string>): Inspection {
  const machineId = seen.parsed && ids.get(seen.parsed.ident.machineId);
  if (!machineId) {
    const station = seen.body?.source?.station;
    return typeof station === 'string' && station ? { ...seen, claim: station } : seen;
  }
  const ident = { ...seen.parsed!.ident, machineId, address: seen.parsed!.ident.machineId };
  return { ...seen, parsed: { ...seen.parsed!, ident } };
}

function withEvent(seen: Inspection, event: string): Inspection {
  const body = seen.body as Envelope;
  return { ...seen, body: { ...body, body: { ...body.body, event } } };
}

/** Another event as the receipt: the arrival first, then that event; reported arrivals are dropped. */
function inferReceipt(seen: Inspection, from: ReceiptFrom): Inspection[] {
  if (seen.parsed?.kind !== MESSAGE_KIND.JOB || !seen.body) return [seen];
  const event = seen.body.body?.event;
  if (event === JOB_EVENT.ARRIVED) return [];
  if (event === from) return [withEvent(seen, JOB_EVENT.ARRIVED), seen];
  return [seen];
}

export function genericCodec(opts: GenericCodecOptions): LineCodec {
  const receiptFrom = opts.receiptFrom ?? RECEIPT_FROM.ARRIVED;
  const ids = addressMap(opts.line);
  const rowOps = opts.rowOps ? declaredRowOps({ rowOps: opts.rowOps }) : [];
  return {
    root: opts.root,
    channels: GENERIC_CHANNELS,
    unitsPerDispatch: opts.unitsPerDispatch ?? null,
    dispatchOn: opts.dispatchOn ?? DISPATCH_ON.CREATED,
    retainedAlarms: true,
    ...(opts.rowOps ? { rowOps: opts.rowOps } : {}),
    decode(topic, payload, retained) {
      const seen = atMachine(inspectMessage(opts.root, topic, payload, retained, rowOps), ids);
      if (!seen.parsed) return [];
      return receiptFrom === RECEIPT_FROM.ARRIVED ? [seen] : inferReceipt(seen, receiptFrom);
    },
    encode(ident, command) {
      return [{ topic: machineTopic(opts.root, ident, CHANNEL.CMD), payload: JSON.stringify(buildEnvelope(ident, command, { at: command.issuedAt })) }];
    },
  };
}
