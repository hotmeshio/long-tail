import { randomUUID } from 'crypto';
import { connect, NatsConnection, StringCodec, Subscription } from 'nats';

import { config } from '../../modules/config';
import { loggerRegistry } from '../logger';
import { natsServers } from '../messaging/nats/servers';
import type { LTEvent, LTEventAdapter } from '../../types';
import type { LTMessage, LTMessagingProvider, LTSubscription } from '../../types/messaging';

/** The part of Long Tail's messaging the adapter uses. */
export type EventMessaging = Pick<LTMessagingProvider, 'connected' | 'pubsub'>;

const sc = StringCodec();

/**
 * NATS event adapter — publish AND subscribe.
 *
 * Publishes LTEvent payloads as JSON to NATS subjects
 * following the pattern: `{subjectPrefix}.{event.type}`
 *
 * When a CallbackEventAdapter is bridged via `setCallbackBridge()`,
 * this adapter also subscribes to `{subjectPrefix}.>` and forwards
 * events from other containers to the local callback adapter.
 * An `_originId` field prevents the publishing container from
 * re-dispatching its own events.
 *
 * Given `messaging` (Long Tail's messaging, `start({ messaging })`), it publishes
 * and bridges over that connection; otherwise it opens a connection of its own.
 *
 * Usage:
 * ```typescript
 * import { eventRegistry, NatsEventAdapter } from '@hotmeshio/long-tail';
 *
 * eventRegistry.register(new NatsEventAdapter());
 * await eventRegistry.connect();
 * ```
 */
export class NatsEventAdapter implements LTEventAdapter {
  private nc: NatsConnection | null = null;
  private sub: Subscription | null = null;
  private readonly messaging: EventMessaging | null;
  private bridge: LTSubscription | null = null;
  private url: string;
  private _wsUrl: string | null;
  private _wsProxyTarget: string | null;
  private _wsProxyBasePath = '';
  private subjectPrefix: string;
  private token?: string;
  private originId = randomUUID();
  private callbackAdapter: LTEventAdapter | null = null;

  constructor(options?: { url?: string; wsUrl?: string; wsProxy?: string; subjectPrefix?: string; token?: string; messaging?: EventMessaging }) {
    this.messaging = options?.messaging ?? null;
    this.url = options?.url || config.NATS_URL;
    this._wsUrl = options?.wsUrl || config.NATS_WS_URL || null;
    this._wsProxyTarget = options?.wsProxy || null;
    this.subjectPrefix = options?.subjectPrefix || 'lt.events';
    this.token = options?.token || config.NATS_TOKEN || undefined;
  }

  /**
   * Public NATS WebSocket URL for browser connections.
   * When a wsProxy is configured, this can be set dynamically
   * via `setWsUrl()` once the server's public address is known.
   */
  get wsUrl(): string | null {
    return this._wsUrl;
  }

  /** Set the browser-facing WebSocket URL (called by proxy setup). */
  setWsUrl(url: string): void {
    this._wsUrl = url;
  }

  /** Internal NATS WS target for the proxy to bridge to (e.g. ws://nats:9222). */
  get wsProxyTarget(): string | null {
    return this._wsProxyTarget;
  }

  /** BasePath the proxy is mounted at (e.g. /longtail). Set by LTExpressAdapter. */
  get wsProxyBasePath(): string {
    return this._wsProxyBasePath;
  }

  /** Set the proxy basePath (called by LTExpressAdapter.attachServer). */
  setWsProxyBasePath(basePath: string): void {
    this._wsProxyBasePath = basePath;
  }

  /** NATS auth token for browser connections. */
  get authToken(): string | null {
    return this.token || null;
  }

  /**
   * Bridge NATS → local callback adapter for cross-container dispatch.
   * Part of the LTEventAdapter contract. Call before `connect()`.
   */
  setCallbackBridge(adapter: LTEventAdapter): void {
    this.callbackAdapter = adapter;
  }

  async connect(): Promise<void> {
    if (this.messaging) {
      if (this.callbackAdapter) this.bridge = this.messaging.pubsub.subscribe(`${this.subjectPrefix}.>`, (m) => this.bridgeIn(m));
      return;
    }
    this.nc = await connect({
      servers: natsServers(this.url),
      token: this.token,
    });
    loggerRegistry.info(`[lt-events:nats] connected to ${this.url}`);

    // Subscribe to all events for cross-container bridging
    if (this.callbackAdapter) {
      const adapter = this.callbackAdapter;
      this.sub = this.nc.subscribe(`${this.subjectPrefix}.>`);
      loggerRegistry.info(`[lt-events:nats] subscribed to ${this.subjectPrefix}.> for cross-container bridge`);

      (async () => {
        for await (const msg of this.sub!) {
          try {
            const event = JSON.parse(sc.decode(msg.data)) as LTEvent & { _originId?: string };
            // Skip events that originated from this container
            if (event._originId === this.originId) continue;
            loggerRegistry.info(`[lt-events:nats] bridge received: ${event.type} from ${event._originId?.slice(0, 8)}`);
            adapter.publish(event);
          } catch {
            // Malformed message — skip
          }
        }
      })();
    }
  }

  /** An event from another container, handed to the local callback adapter. */
  private bridgeIn(m: LTMessage): void {
    try {
      const event = JSON.parse(m.payload) as LTEvent & { _originId?: string };
      if (event._originId === this.originId) return;
      this.callbackAdapter?.publish(event);
    } catch {
      // Malformed message, skip
    }
  }

  async publish(event: LTEvent): Promise<void> {
    const subject = `${this.subjectPrefix}.${event.type}`;
    const enriched = { ...event, _originId: this.originId };
    if (this.messaging) {
      if (this.messaging.connected) await this.messaging.pubsub.publish(subject, JSON.stringify(enriched));
      return;
    }
    if (!this.nc) return;
    this.nc.publish(subject, sc.encode(JSON.stringify(enriched)));
    loggerRegistry.info(`[lt-events:nats] published: ${subject} (origin=${this.originId.slice(0, 8)})`);
  }

  async disconnect(): Promise<void> {
    if (this.bridge) {
      await this.bridge.close();
      this.bridge = null;
    }
    if (this.sub) {
      this.sub.unsubscribe();
      this.sub = null;
    }
    if (this.nc) {
      await this.nc.drain();
      this.nc = null;
      loggerRegistry.info('[lt-events:nats] disconnected');
    }
  }
}
