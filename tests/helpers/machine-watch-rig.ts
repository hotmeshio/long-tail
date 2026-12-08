/**
 * A gateway on a bare broker with the press played by hand, for watch tests:
 * park a watch, publish the press's messages, read the row back.
 */

import { MachineGateway, type GatewaySettings } from '../../services/machines/gateway/gateway';
import { silentLog } from '../../services/machines/gateway/log';
import type { NamedReducer } from '../../services/machines/gateway/watch';
import { commandTarget } from '../../services/machines/commands';
import { machineWatch, type WatchSpec } from '../../services/machines/watch';
import { identOf } from '../../lib/machines/line';
import { CHANNEL, REPLY_STATUS, alarmTopic, buildEnvelope, lineFilter, machineTopic, type LineCodec } from '../../lib/machines/protocol';
import { MemoryBroker, MemoryEscalationFeed, MemoryMachineBus } from '../../lib/machines/transport';
import { FLEET, FakeLongTail, type FakeRow } from '../../services/machines/testing/fake-long-tail';
import { DEMO_FLEET } from '../../examples/workflows/machine-line/fleet';
import { GATEWAY_SETTINGS, facetsFor } from './machine-line-gateway-harness';
import { until } from '../../services/machines/testing/wait';
import { ROOT } from './machine-line-fixtures';

export const PRESS = 'press-01';
export const PRESS_ROLE = 'line-bond';
const ident = identOf(DEMO_FLEET, PRESS);

export interface WatchRig {
  broker: MemoryBroker;
  lt: FakeLongTail;
  gateway: MachineGateway;
  start(): Promise<MachineGateway>;
}

export interface WatchRigOptions {
  settings?: Partial<GatewaySettings>;
  /** The press accepts every command, so a handoff into it is dispatched and claimed. */
  pressAccepts?: boolean;
  codec?: LineCodec;
  reducers?: Record<string, NamedReducer>;
}

export async function startWatchRig(opts: WatchRigOptions = {}): Promise<WatchRig> {
  const broker = new MemoryBroker();
  const feed = new MemoryEscalationFeed(broker);
  const lt = new FakeLongTail(feed);
  const rig = { broker, lt } as WatchRig;
  if (opts.pressAccepts) {
    broker.connect('press-hand');
    broker.subscribe('press-hand', machineTopic(ROOT, ident, CHANNEL.CMD), (msg) => {
      const cmd = JSON.parse(msg.payload.toString()).body;
      broker.publish(machineTopic(ROOT, ident, CHANNEL.REPLY), JSON.stringify(buildEnvelope(ident, { cmdId: cmd.cmdId, status: REPLY_STATUS.ACCEPTED, reason: '' })));
    });
  }
  rig.start = async () => {
    const gateway = new MachineGateway({
      bus: new MemoryMachineBus(broker, lineFilter(ROOT, DEMO_FLEET.siteId, DEMO_FLEET.lineId)),
      feed, lt, line: DEMO_FLEET, settings: { ...GATEWAY_SETTINGS, ...opts.settings }, log: silentLog,
      ...(opts.codec ? { codec: opts.codec } : {}), ...(opts.reducers ? { reducers: opts.reducers } : {}),
    });
    await gateway.start();
    return gateway;
  };
  rig.gateway = await rig.start();
  return rig;
}

/** Park a watch on the press, as a workflow would. */
export function parkWatch(rig: WatchRig, spec: WatchSpec, machineId = PRESS): FakeRow {
  return rig.lt.parkRow(machineWatch(commandTarget(DEMO_FLEET, machineId), spec) as any);
}

/** Park a row with a spec the builder would refuse, as a hand-written row might. */
export function parkRaw(rig: WatchRig, metadata: Record<string, unknown>, role = PRESS_ROLE): FakeRow {
  return rig.lt.parkRow({ type: 'machine-watch', role, metadata: { siteId: DEMO_FLEET.siteId, lineId: DEMO_FLEET.lineId, machineId: PRESS, ...metadata } });
}

export function job(rig: WatchRig, event: string, extra: Record<string, unknown> = {}): void {
  rig.broker.publish(machineTopic(ROOT, ident, CHANNEL.JOB), JSON.stringify(buildEnvelope(ident, {
    event, jobId: 'J1', unitId: 'U1', orderRef: 'ORD-1', recipe: null, carrierId: null, ...extra,
  })));
}

export function alarm(rig: WatchRig, active: boolean, alarmId = 'A-7', level = 'critical'): void {
  rig.broker.publish(alarmTopic(ROOT, ident, alarmId), JSON.stringify(buildEnvelope(ident, {
    alarmId, code: 'F-7', level, text: 'feed ran out', active, raisedAt: '2026-12-03T10:00:00.000Z',
    clearedAt: active ? null : '2026-12-03T10:05:00.000Z', clearedBy: null, ackedBy: null, ackedAt: null,
    zone: null, autoClears: false, action: null, jobId: 'J1',
  })), active);
}

export function presence(rig: WatchRig, online: boolean): void {
  rig.broker.publish(machineTopic(ROOT, ident, CHANNEL.PRESENCE), JSON.stringify(buildEnvelope(ident, { online, software: '1.0.0' })), true);
}

export const keysOf = (row: FakeRow) => row.items.map((i) => i.itemKey);

/** A handoff into the press, with `metadata` beside its facets and an optional envelope, once the press has accepted and claimed it. */
export async function runningHandoff(rig: WatchRig, metadata: Record<string, unknown> = {}, envelope?: Record<string, unknown>): Promise<FakeRow> {
  const row = rig.lt.park(PRESS_ROLE, { ...facetsFor('U1', null, PRESS), ...metadata } as ReturnType<typeof facetsFor>, envelope);
  await until(() => rig.lt.rows.get(row.id)?.assigned_to === FLEET);
  return row;
}
