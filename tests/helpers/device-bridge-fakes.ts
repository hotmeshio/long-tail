import type { InboundMessage, LinkWill } from '../../lib/machines/transport/delivery';
import {
  DeviceBridge, type BridgeLeadership, type BridgedDevice, type BridgeSession, type DeviceBridgeLog,
} from '../../services/machines/device-bridge';
import type { MqttEndpoint } from '../../types/machines';

export const SITE = { url: 'mqtt://site:1883', protocolVersion: 4 } as const;
export const PRINTER = { url: 'mqtts://printer-1:8883', protocolVersion: 4, username: 'bblp', password: 'code' } as const;

export class FakeSession implements BridgeSession {
  connected = true;
  published: { topic: string; payload: string; qos: number; retain: boolean }[] = [];
  private handlers: { filter: string; handler: (msg: InboundMessage) => void }[] = [];
  private listeners: ((up: boolean) => void)[] = [];
  closed?: boolean;

  constructor(readonly endpoint: MqttEndpoint, readonly clientId: string, readonly will?: LinkWill, private readonly refused?: Set<string>) {}

  async publish(topic: string, payload: string, qos: 0 | 1, retain = false): Promise<void> {
    this.published.push({ topic, payload, qos, retain });
  }
  async subscribe(filter: string, handler: (msg: InboundMessage) => void): Promise<void> {
    if (this.refused?.has(filter)) throw new Error('subscribe refused');
    this.handlers.push({ filter, handler });
  }
  onStatus(listener: (up: boolean) => void): void {
    this.listeners.push(listener);
  }
  async close(graceful: boolean): Promise<void> {
    this.closed = graceful;
    this.connected = false;
  }
  deliver(topic: string, payload: string, retained?: boolean): void {
    for (const h of this.handlers.filter((x) => x.filter === topic)) h.handler({ topic, payload, retained, deliveries: 1 });
  }
  status(up: boolean): void {
    this.connected = up;
    for (const l of this.listeners) l(up);
  }
}

/** Sessions by broker; a broker listed in `down` refuses to connect, and a filter in `refused` fails to subscribe. */
export function fakeBrokers() {
  const sessions: FakeSession[] = [];
  const down = new Set<string>();
  const refused = new Set<string>();
  const open = async (endpoint: MqttEndpoint, clientId: string, opts: { will?: LinkWill }) => {
    if (down.has(endpoint.url)) throw new Error('connection refused');
    const s = new FakeSession(endpoint, clientId, opts.will, refused);
    sessions.push(s);
    return s;
  };
  const at = (url: string) => sessions.filter((s) => s.endpoint.url === url).at(-1);
  return { sessions, down, refused, open, at };
}

/** Leads at once, until told the lock was lost. */
export function fakeLeadership() {
  let lost: ((err: Error) => Promise<void>) | undefined;
  const leadership: BridgeLeadership & { lose(): Promise<void> } = {
    async run(lead, onLost) { lost = onLost; await lead(); },
    async stop() { /* nothing held */ },
    async lose() { await lost?.(new Error('connection lost')); },
  };
  return leadership;
}

export function recordingLog() {
  const events: string[] = [];
  const log: DeviceBridgeLog = { info: (e) => events.push(e), warn: (e) => events.push(e), error: (e) => events.push(e) };
  return { events, log };
}

export function printer(onUp?: BridgedDevice['onUp']): BridgedDevice {
  return {
    key: 'PRN-001',
    remote: PRINTER,
    inbound: [{ remote: 'device/PRN-001/report', local: 'line/v1/site-1/printer/PRN-001/report' }],
    outbound: [{ local: 'line/v1/site-1/printer/PRN-001/request', remote: 'device/PRN-001/request' }],
    presence: 'line/v1/site-1/printer/PRN-001/bridge',
    onUp,
  };
}

export const presence = (s: FakeSession | undefined) => s?.published.filter((p) => p.topic.endsWith('/bridge')).map((p) => p.payload);

/** Starts bridges over the fakes and stops every one after a test. */
export function bridgeHarness() {
  const running: DeviceBridge[] = [];
  const bridge = (brokers: ReturnType<typeof fakeBrokers>, devices: BridgedDevice[], extra: Partial<ConstructorParameters<typeof DeviceBridge>[0]> = {}) => {
    const b = new DeviceBridge({ site: SITE, devices, leadershipKey: 'lt-device-bridge:site-1/printer', clientIdPrefix: 'site-1-printer-bridge', open: brokers.open, leadership: fakeLeadership(), retryMs: 5, log: recordingLog().log, ...extra });
    running.push(b);
    b.start();
    return b;
  };
  const stopAll = async () => {
    for (const b of running.splice(0)) await b.stop();
  };
  return { bridge, stopAll };
}
