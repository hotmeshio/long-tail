/**
 * Carries devices that host their own MQTT broker onto the site broker. For
 * each device the bridge holds a session on the device's broker and one on the
 * site's, copies the device's topics across in both directions, and keeps a
 * retained presence topic on the site: `1` while the device's broker answers,
 * `0` while it does not. A site broker that cannot dial out (NATS) reaches
 * such devices this way.
 *
 * One bridge runs across every replica. It leads through a Postgres advisory
 * lock, so when its node stops, another node's bridge takes the devices over.
 * The site session's client id is the same on every node, so a new owner's
 * session replaces the old one, and presence is republished on an interval,
 * so a late will from a node that died cannot leave a device marked down.
 */

import type { InboundMessage, LinkWill } from '../../lib/machines/transport/delivery';
import { MqttSession } from '../../lib/machines/transport/mqtt-session';
import type { BridgedDevice, BridgedTopic, MqttEndpoint } from '../../types/machines';

export type { BridgedDevice, BridgedTopic };
import { LineLeadership } from './leadership';

export const DEVICE_BRIDGE_LOG = {
  STANDBY: 'device_bridge.standby',
  LEADING: 'device_bridge.leading',
  LEADERSHIP_LOST: 'device_bridge.leadership_lost',
  START_FAILED: 'device_bridge.start_failed',
  DEVICE_UP: 'device_bridge.device.up',
  DEVICE_DOWN: 'device_bridge.device.down',
  DEVICE_UNREACHABLE: 'device_bridge.device.unreachable',
  SITE_UNREACHABLE: 'device_bridge.site.unreachable',
  DROPPED: 'device_bridge.message.dropped',
  HOOK_FAILED: 'device_bridge.hook.failed',
} as const;
export type DeviceBridgeLogEvent = typeof DEVICE_BRIDGE_LOG[keyof typeof DEVICE_BRIDGE_LOG];

export interface DeviceBridgeLog {
  info(event: DeviceBridgeLogEvent, context?: Record<string, unknown>): void;
  warn(event: DeviceBridgeLogEvent, context?: Record<string, unknown>): void;
  error(event: DeviceBridgeLogEvent, context?: Record<string, unknown>): void;
}

const consoleBridgeLog: DeviceBridgeLog = {
  info: (event, context) => console.log(JSON.stringify({ level: 'info', event, ...context })),
  warn: (event, context) => console.warn(JSON.stringify({ level: 'warn', event, ...context })),
  error: (event, context) => console.error(JSON.stringify({ level: 'error', event, ...context })),
};

/** What the presence topic carries. */
export const DEVICE_PRESENCE = { UP: '1', DOWN: '0' } as const;

const PRESENCE_EVERY_MS = 30_000;
const RETRY_MS = 5_000;

/** The part of an MQTT session the bridge uses. */
export interface BridgeSession {
  readonly connected: boolean;
  publish(topic: string, payload: string, qos: 0 | 1, retain?: boolean): Promise<void>;
  subscribe(filter: string, handler: (msg: InboundMessage) => void): Promise<void>;
  onStatus(listener: (up: boolean) => void): void;
  close(graceful: boolean): Promise<void>;
}

export type OpenBridgeSession = (endpoint: MqttEndpoint, clientId: string, opts: { will?: LinkWill }) => Promise<BridgeSession>;

export interface BridgeLeadership {
  run(lead: () => Promise<void>, lost: (err: Error) => Promise<void>): Promise<void>;
  stop(): Promise<void>;
}

export interface DeviceBridgeOptions {
  /** The site broker. */
  site: MqttEndpoint;
  devices: BridgedDevice[];
  /** The advisory lock key; one bridge per key leads across every replica. */
  leadershipKey: string;
  /** Session client ids are `<prefix>-<device key>`. */
  clientIdPrefix: string;
  presenceEveryMs?: number;
  retryMs?: number;
  log?: DeviceBridgeLog;
  open?: OpenBridgeSession;
  leadership?: BridgeLeadership;
}

/** For a bridge run inside a lead its caller already holds, such as a fleet's gateway. */
export const HELD_LEADERSHIP: BridgeLeadership = { run: async (lead) => { await lead(); }, stop: async () => undefined };

const openMqtt: OpenBridgeSession = (endpoint, clientId, opts) => MqttSession.open(endpoint, clientId, opts);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One device: its broker's session, its site session, and the presence between them. */
class DeviceLink {
  private site?: BridgeSession;
  private remote?: BridgeSession;
  private up = false;
  private stopped = false;
  private timer?: NodeJS.Timeout;

  constructor(private readonly device: BridgedDevice, private readonly opts: Required<Pick<DeviceBridgeOptions, 'site' | 'clientIdPrefix' | 'presenceEveryMs' | 'retryMs' | 'log' | 'open'>>) {}

  private get clientId(): string {
    return `${this.opts.clientIdPrefix}-${this.device.key}`;
  }

  async start(): Promise<void> {
    // 1. Site session, whose will marks the device down; 2. site topics to the device; 3. the device's broker.
    // Presence waits for the first try at the device's broker, so a new owner never flaps a reachable device to 0.
    const will = { topic: this.device.presence, payload: DEVICE_PRESENCE.DOWN, retain: true };
    this.site = await this.retry(() => this.opts.open({ ...this.opts.site, clean: true }, this.clientId, { will }), DEVICE_BRIDGE_LOG.SITE_UNREACHABLE);
    if (!this.site) return;
    this.site.onStatus((siteUp) => siteUp && this.publishPresence());
    for (const topic of this.device.outbound) await this.site.subscribe(topic.local, (msg) => this.toDevice(topic.remote, msg.payload));
    this.timer = setInterval(() => this.publishPresence(), this.opts.presenceEveryMs);
    this.remote = await this.retry(() => this.opts.open({ ...this.device.remote, clean: true }, this.clientId, {}), DEVICE_BRIDGE_LOG.DEVICE_UNREACHABLE, () => this.publishPresence());
    if (!this.remote) return;
    this.remote.onStatus((remoteUp) => this.setUp(remoteUp));
    for (const topic of this.device.inbound) {
      await this.remote.subscribe(topic.remote, (msg) => this.site?.publish(topic.local, msg.payload, 0).catch(() => undefined));
    }
    this.setUp(true);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    // Graceful: the will is dropped, so presence stays as it was until the next owner republishes it.
    await this.remote?.close(true).catch(() => undefined);
    await this.site?.close(true).catch(() => undefined);
  }

  /** Open until it connects or the link stops; undefined once stopped. `firstFailed` runs once, on the first refusal. */
  private async retry(open: () => Promise<BridgeSession>, failed: DeviceBridgeLogEvent, firstFailed?: () => Promise<void>): Promise<BridgeSession | undefined> {
    let warned = false;
    while (!this.stopped) {
      try {
        const session = await open();
        if (!this.stopped) return session;
        await session.close(true);
        return undefined;
      } catch (err) {
        if (!warned) {
          this.opts.log.warn(failed, { device: this.device.key, error: (err as Error).message });
          await firstFailed?.();
        }
        warned = true;
        await wait(this.opts.retryMs);
      }
    }
    return undefined;
  }

  private setUp(up: boolean): void {
    if (this.stopped || up === this.up) return;
    this.up = up;
    this.opts.log.info(up ? DEVICE_BRIDGE_LOG.DEVICE_UP : DEVICE_BRIDGE_LOG.DEVICE_DOWN, { device: this.device.key });
    void this.publishPresence();
    if (up && this.device.onUp) {
      this.device.onUp((topic, payload) => this.toDevice(topic, payload)).catch((err) => {
        this.opts.log.warn(DEVICE_BRIDGE_LOG.HOOK_FAILED, { device: this.device.key, error: (err as Error).message });
      });
    }
  }

  private async publishPresence(): Promise<void> {
    if (this.stopped || !this.site?.connected) return;
    await this.site.publish(this.device.presence, this.up ? DEVICE_PRESENCE.UP : DEVICE_PRESENCE.DOWN, 1, true).catch(() => undefined);
  }

  private async toDevice(topic: string, payload: string): Promise<void> {
    if (!this.up || !this.remote) {
      this.opts.log.warn(DEVICE_BRIDGE_LOG.DROPPED, { device: this.device.key, topic });
      return;
    }
    await this.remote.publish(topic, payload, 0).catch(() => undefined);
  }
}

export class DeviceBridge {
  private links: DeviceLink[] = [];
  private stopped = false;
  private readonly leadership: BridgeLeadership;
  private readonly log: DeviceBridgeLog;

  constructor(private readonly opts: DeviceBridgeOptions) {
    const keys = opts.devices.map((d) => d.key);
    const repeated = keys.find((key, i) => keys.indexOf(key) !== i);
    if (repeated) throw new Error(`DeviceBridge: device key ${repeated} is used twice`);
    this.leadership = opts.leadership ?? new LineLeadership(opts.leadershipKey);
    this.log = opts.log ?? consoleBridgeLog;
  }

  /** Contend for the lead; the devices are bridged while this replica holds it. */
  start(): void {
    const where = { bridge: this.opts.leadershipKey, devices: this.opts.devices.length };
    this.log.info(DEVICE_BRIDGE_LOG.STANDBY, where);
    this.leadership.run(async () => this.lead(), async (err) => {
      this.log.warn(DEVICE_BRIDGE_LOG.LEADERSHIP_LOST, { ...where, error: err.message });
      await this.stopLinks();
    }).catch((err) => this.log.error(DEVICE_BRIDGE_LOG.START_FAILED, { ...where, error: err.message }));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.stopLinks();
    await this.leadership.stop();
  }

  private lead(): void {
    if (this.stopped) return;
    this.log.info(DEVICE_BRIDGE_LOG.LEADING, { bridge: this.opts.leadershipKey, devices: this.opts.devices.length });
    const settings = {
      site: this.opts.site,
      clientIdPrefix: this.opts.clientIdPrefix,
      presenceEveryMs: this.opts.presenceEveryMs ?? PRESENCE_EVERY_MS,
      retryMs: this.opts.retryMs ?? RETRY_MS,
      log: this.log,
      open: this.opts.open ?? openMqtt,
    };
    this.links = this.opts.devices.map((device) => new DeviceLink(device, settings));
    for (const link of this.links) {
      link.start().catch((err) => this.log.error(DEVICE_BRIDGE_LOG.START_FAILED, { bridge: this.opts.leadershipKey, error: (err as Error).message }));
    }
  }

  private async stopLinks(): Promise<void> {
    const links = this.links;
    this.links = [];
    await Promise.all(links.map((link) => link.stop()));
  }
}
