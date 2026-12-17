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
 * A bridge that stops marks its devices down; one that loses the lead leaves
 * presence as it was for the next owner.
 *
 * A device's reports reach the site at QoS 1, so a subscriber's persistent
 * session holds them across its own reconnect. A report that arrives while the
 * bridge's site session is away is dropped; when that session returns, the
 * device's `onUp` hook runs again, so a device that reports only changes is
 * asked for its full state and the site misses no change it made meanwhile.
 */

import type { InboundMessage, LinkWill } from '../../lib/machines/transport/delivery';
import { MqttSession } from '../../lib/machines/transport/mqtt-session';
import type { BridgedDevice, BridgedTopic, MqttEndpoint } from '../../types/machines';

import { consoleLog, type EventLog } from './gateway/log';
import { LineLeadership } from './leadership';

export type { BridgedDevice, BridgedTopic };

export const DEVICE_BRIDGE_LOG = {
  STANDBY: 'device_bridge.standby',
  LEADING: 'device_bridge.leading',
  LEADERSHIP_LOST: 'device_bridge.leadership_lost',
  START_FAILED: 'device_bridge.start_failed',
  DEVICE_UP: 'device_bridge.device.up',
  DEVICE_DOWN: 'device_bridge.device.down',
  DEVICE_UNREACHABLE: 'device_bridge.device.unreachable',
  LINK_FAILED: 'device_bridge.device.link_failed',
  SITE_UNREACHABLE: 'device_bridge.site.unreachable',
  DROPPED: 'device_bridge.message.dropped',
  HOOK_FAILED: 'device_bridge.hook.failed',
} as const;
export type DeviceBridgeLogEvent = typeof DEVICE_BRIDGE_LOG[keyof typeof DEVICE_BRIDGE_LOG];

export type DeviceBridgeLog = EventLog<DeviceBridgeLogEvent>;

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
  /** Whether this wiring got as far as the device's broker. */
  private triedDevice = false;

  constructor(private readonly device: BridgedDevice, private readonly opts: Required<Pick<DeviceBridgeOptions, 'site' | 'clientIdPrefix' | 'presenceEveryMs' | 'retryMs' | 'log' | 'open'>>) {}

  private get clientId(): string {
    return `${this.opts.clientIdPrefix}-${this.device.key}`;
  }

  /** Wire the device, and again from nothing when a step fails, until it holds or the link stops. */
  async start(): Promise<void> {
    while (!this.stopped) {
      try {
        await this.wire();
        return;
      } catch (err) {
        this.opts.log.warn(DEVICE_BRIDGE_LOG.LINK_FAILED, { device: this.device.key, error: (err as Error).message });
        // A step that failed on the site says nothing about the device, so its presence stays as it was
        await this.unwire(this.triedDevice);
        await wait(this.opts.retryMs);
      }
    }
  }

  /** `handOff` leaves presence as it was for the next owner; otherwise the device is marked down. */
  async stop(handOff = false): Promise<void> {
    this.stopped = true;
    await this.unwire(!handOff);
  }

  private async wire(): Promise<void> {
    // 1. Site session, whose will marks the device down; 2. site topics to the device; 3. the device's broker.
    // Presence waits for the first try at the device's broker, so a new owner never flaps a reachable device to 0.
    this.triedDevice = false;
    const will = { topic: this.device.presence, payload: DEVICE_PRESENCE.DOWN, retain: true };
    const site = await this.retry(() => this.opts.open({ ...this.opts.site, clean: true }, this.clientId, { will }), DEVICE_BRIDGE_LOG.SITE_UNREACHABLE);
    if (!site) return;
    this.site = site;
    site.onStatus((siteUp) => {
      if (!siteUp) return;
      void this.publishPresence();
      this.runOnUp();
    });
    for (const topic of this.device.outbound) await site.subscribe(topic.local, (msg) => this.fromSite(topic.remote, msg));
    if (this.stopped) return;
    this.timer = setInterval(() => this.publishPresence(), this.opts.presenceEveryMs);
    this.triedDevice = true;
    const remote = await this.retry(() => this.opts.open({ ...this.device.remote, clean: true }, this.clientId, {}), DEVICE_BRIDGE_LOG.DEVICE_UNREACHABLE, () => this.publishPresence());
    if (!remote) return;
    this.remote = remote;
    for (const topic of this.device.inbound) await remote.subscribe(topic.remote, (msg) => this.toSite(topic.local, msg.payload));
    // The device counts as up only once its topics are subscribed.
    remote.onStatus((remoteUp) => this.remote === remote && this.setUp(remoteUp));
    this.setUp(remote.connected);
  }

  /** Close both sessions. A graceful close drops the will, so `markDown` publishes it first. */
  private async unwire(markDown: boolean): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    const { site, remote } = this;
    this.site = undefined;
    this.remote = undefined;
    this.up = false;
    await remote?.close(true).catch(() => undefined);
    if (markDown && site?.connected) await site.publish(this.device.presence, DEVICE_PRESENCE.DOWN, 1, true).catch(() => undefined);
    await site?.close(true).catch(() => undefined);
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
    this.runOnUp();
  }

  /** The device's hook, while the device is up: when its broker comes up, and when the site session returns. */
  private runOnUp(): void {
    if (this.stopped || !this.up || !this.device.onUp) return;
    this.device.onUp((topic, payload) => this.toDevice(topic, payload)).catch((err) => {
      this.opts.log.warn(DEVICE_BRIDGE_LOG.HOOK_FAILED, { device: this.device.key, error: (err as Error).message });
    });
  }

  private async publishPresence(): Promise<void> {
    if (this.stopped || !this.site?.connected) return;
    await this.site.publish(this.device.presence, this.up ? DEVICE_PRESENCE.UP : DEVICE_PRESENCE.DOWN, 1, true).catch(() => undefined);
  }

  /** A retained message is replayed on every resubscribe, so it is not carried to the device. */
  private async fromSite(topic: string, msg: InboundMessage): Promise<void> {
    if (msg.retained) return;
    await this.toDevice(topic, msg.payload);
  }

  private async toDevice(topic: string, payload: string): Promise<void> {
    if (!this.up || !this.remote) {
      this.opts.log.warn(DEVICE_BRIDGE_LOG.DROPPED, { device: this.device.key, topic });
      return;
    }
    await this.remote.publish(topic, payload, 0).catch(() => undefined);
  }

  /** A report that arrives while the site is away is dropped, so none is queued and replayed stale. */
  private toSite(topic: string, payload: string): void {
    if (!this.site?.connected) return;
    this.site.publish(topic, payload, 1).catch(() => undefined);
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
    this.log = opts.log ?? consoleLog;
  }

  /** Contend for the lead; the devices are bridged while this replica holds it. */
  start(): void {
    const where = { bridge: this.opts.leadershipKey, devices: this.opts.devices.length };
    this.log.info(DEVICE_BRIDGE_LOG.STANDBY, where);
    this.leadership.run(async () => this.lead(), async (err) => {
      this.log.warn(DEVICE_BRIDGE_LOG.LEADERSHIP_LOST, { ...where, error: err.message });
      await this.stopLinks(true);
    }).catch((err) => this.log.error(DEVICE_BRIDGE_LOG.START_FAILED, { ...where, error: err.message }));
  }

  /** Stop bridging and mark every device down. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.stopLinks(false);
    await this.leadership.stop();
  }

  /** Stop bridging and leave presence as it is, for the owner that takes the devices next. */
  async handOff(): Promise<void> {
    this.stopped = true;
    await this.stopLinks(true);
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

  private async stopLinks(handOff: boolean): Promise<void> {
    const links = this.links;
    this.links = [];
    await Promise.all(links.map((link) => link.stop(handOff)));
  }
}
