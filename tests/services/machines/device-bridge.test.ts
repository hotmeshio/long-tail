import { describe, it, expect, afterEach } from 'vitest';

import type { InboundMessage, LinkWill } from '../../../lib/machines/transport/delivery';
import {
  DEVICE_BRIDGE_LOG, DeviceBridge, type BridgeLeadership, type BridgedDevice, type BridgeSession, type DeviceBridgeLog,
} from '../../../services/machines/device-bridge';
import type { MqttEndpoint } from '../../../types/machines';
import { sleep, until } from '../../../services/machines/testing/wait';

const SITE = { url: 'mqtt://site:1883', protocolVersion: 4 } as const;
const PRINTER = { url: 'mqtts://printer-1:8883', protocolVersion: 4, username: 'bblp', password: 'code' } as const;

class FakeSession implements BridgeSession {
  connected = true;
  published: { topic: string; payload: string; qos: number; retain: boolean }[] = [];
  private handlers: { filter: string; handler: (msg: InboundMessage) => void }[] = [];
  private listeners: ((up: boolean) => void)[] = [];
  closed?: boolean;

  constructor(readonly endpoint: MqttEndpoint, readonly clientId: string, readonly will?: LinkWill) {}

  async publish(topic: string, payload: string, qos: 0 | 1, retain = false): Promise<void> {
    this.published.push({ topic, payload, qos, retain });
  }
  async subscribe(filter: string, handler: (msg: InboundMessage) => void): Promise<void> {
    this.handlers.push({ filter, handler });
  }
  onStatus(listener: (up: boolean) => void): void {
    this.listeners.push(listener);
  }
  async close(graceful: boolean): Promise<void> {
    this.closed = graceful;
    this.connected = false;
  }
  deliver(topic: string, payload: string): void {
    for (const h of this.handlers.filter((x) => x.filter === topic)) h.handler({ topic, payload, deliveries: 1 });
  }
  status(up: boolean): void {
    this.connected = up;
    for (const l of this.listeners) l(up);
  }
}

/** Sessions by broker; a broker listed in `down` refuses to connect. */
function fakeBrokers() {
  const sessions: FakeSession[] = [];
  const down = new Set<string>();
  const open = async (endpoint: MqttEndpoint, clientId: string, opts: { will?: LinkWill }) => {
    if (down.has(endpoint.url)) throw new Error('connection refused');
    const s = new FakeSession(endpoint, clientId, opts.will);
    sessions.push(s);
    return s;
  };
  const at = (url: string) => sessions.filter((s) => s.endpoint.url === url).at(-1);
  return { sessions, down, open, at };
}

/** Leads at once, until told the lock was lost. */
function fakeLeadership() {
  let lost: ((err: Error) => Promise<void>) | undefined;
  const leadership: BridgeLeadership & { lose(): Promise<void> } = {
    async run(lead, onLost) { lost = onLost; await lead(); },
    async stop() { /* nothing held */ },
    async lose() { await lost?.(new Error('connection lost')); },
  };
  return leadership;
}

function recordingLog() {
  const events: string[] = [];
  const log: DeviceBridgeLog = { info: (e) => events.push(e), warn: (e) => events.push(e), error: (e) => events.push(e) };
  return { events, log };
}

function printer(onUp?: BridgedDevice['onUp']): BridgedDevice {
  return {
    key: 'PRN-001',
    remote: PRINTER,
    inbound: [{ remote: 'device/PRN-001/report', local: 'line/v1/site-1/printer/PRN-001/report' }],
    outbound: [{ local: 'line/v1/site-1/printer/PRN-001/request', remote: 'device/PRN-001/request' }],
    presence: 'line/v1/site-1/printer/PRN-001/bridge',
    onUp,
  };
}

const running: DeviceBridge[] = [];
afterEach(async () => {
  for (const b of running.splice(0)) await b.stop();
});

function bridge(brokers: ReturnType<typeof fakeBrokers>, devices: BridgedDevice[], extra: Partial<ConstructorParameters<typeof DeviceBridge>[0]> = {}) {
  const b = new DeviceBridge({ site: SITE, devices, leadershipKey: 'lt-device-bridge:site-1/printer', clientIdPrefix: 'site-1-printer-bridge', open: brokers.open, leadership: fakeLeadership(), retryMs: 5, log: recordingLog().log, ...extra });
  running.push(b);
  b.start();
  return b;
}

const presence = (s: FakeSession | undefined) => s?.published.filter((p) => p.topic.endsWith('/bridge')).map((p) => p.payload);

describe('DeviceBridge', () => {
  it('copies the device report onto the site and site requests to the device, under the same session id on both brokers', async () => {
    const brokers = fakeBrokers();
    bridge(brokers, [printer()]);
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    const site = brokers.at(SITE.url)!;
    const remote = brokers.at(PRINTER.url)!;
    expect(site.clientId).toBe('site-1-printer-bridge-PRN-001');
    expect(remote.clientId).toBe('site-1-printer-bridge-PRN-001');
    expect(remote.endpoint).toMatchObject({ username: 'bblp', password: 'code', clean: true });

    remote.deliver('device/PRN-001/report', '{"print":{"mc_percent":40}}');
    site.deliver('line/v1/site-1/printer/PRN-001/request', '{"pushing":{"command":"pushall"}}');
    expect(site.published).toContainEqual({ topic: 'line/v1/site-1/printer/PRN-001/report', payload: '{"print":{"mc_percent":40}}', qos: 0, retain: false });
    expect(remote.published).toContainEqual({ topic: 'device/PRN-001/request', payload: '{"pushing":{"command":"pushall"}}', qos: 0, retain: false });
  });

  it('keeps presence retained: 0 until the device answers, a will of 0, and 1 while it is up', async () => {
    const brokers = fakeBrokers();
    brokers.down.add(PRINTER.url);
    bridge(brokers, [printer()]);
    await until(() => presence(brokers.at(SITE.url))?.length);
    const site = brokers.at(SITE.url)!;
    expect(site.will).toEqual({ topic: 'line/v1/site-1/printer/PRN-001/bridge', payload: '0', retain: true });
    expect(site.endpoint.clean).toBe(true);
    expect(presence(site)).toEqual(['0']);
    expect(site.published[0]).toMatchObject({ qos: 1, retain: true });

    brokers.down.delete(PRINTER.url);
    await until(() => presence(site)?.includes('1'), 1_000);
    brokers.at(PRINTER.url)!.status(false);
    expect(presence(site)?.at(-1)).toBe('0');
  });

  it('publishes no presence before its first try at the device, so a new owner never flaps a reachable device to 0', async () => {
    const brokers = fakeBrokers();
    bridge(brokers, [printer()]);
    await until(() => presence(brokers.at(SITE.url))?.length);
    expect(presence(brokers.at(SITE.url))![0]).toBe('1');
  });

  it('drops a request while the device is down instead of queueing it', async () => {
    const brokers = fakeBrokers();
    const { events, log } = recordingLog();
    bridge(brokers, [printer()], { log });
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    const remote = brokers.at(PRINTER.url)!;
    remote.status(false);
    brokers.at(SITE.url)!.deliver('line/v1/site-1/printer/PRN-001/request', '{}');
    expect(remote.published).toEqual([]);
    expect(events).toContain(DEVICE_BRIDGE_LOG.DROPPED);
  });

  it('runs the device hook each time its broker comes up, and its sends reach the device', async () => {
    const brokers = fakeBrokers();
    let ups = 0;
    bridge(brokers, [printer(async (send) => { ups++; await send('device/PRN-001/request', 'pushall'); })]);
    await until(() => ups === 1);
    const remote = brokers.at(PRINTER.url)!;
    remote.status(false);
    remote.status(true);
    await until(() => ups === 2);
    expect(remote.published.filter((p) => p.payload === 'pushall')).toHaveLength(2);
  });

  it('republishes presence on an interval, so a late will from another node is corrected', async () => {
    const brokers = fakeBrokers();
    bridge(brokers, [printer()], { presenceEveryMs: 10 });
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    await sleep(60);
    expect(presence(brokers.at(SITE.url))!.filter((p) => p === '1').length).toBeGreaterThan(2);
  });

  it('closes every session gracefully when it loses the lead, so the next owner takes the devices', async () => {
    const brokers = fakeBrokers();
    const leadership = fakeLeadership();
    bridge(brokers, [printer()], { leadership });
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    await leadership.lose();
    expect(brokers.sessions.every((s) => s.closed === true)).toBe(true);
  });

  it('refuses two devices under one key', () => {
    expect(() => new DeviceBridge({ site: SITE, devices: [printer(), printer()], leadershipKey: 'k', clientIdPrefix: 'p', leadership: fakeLeadership() })).toThrow('device key PRN-001 is used twice');
  });
});
