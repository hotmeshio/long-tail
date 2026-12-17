/**
 * One MQTT client with a persistent session (clean start off), shared by the
 * machine link and the controller buses. A session resumed after a restart
 * delivers queued QoS 1 messages right after the connect acknowledgement,
 * before anyone has subscribed again; those are held in the process until a
 * handler for their topic registers, so a queued command is not dropped.
 */

import { readFileSync } from 'fs';
import type { IClientOptions, MqttClient } from 'mqtt';

import type { MqttEndpoint } from '../../../services/machines/config';
import { topicMatches, type InboundMessage, type LinkWill } from './delivery';

const HELD_LIMIT = 1_000;
const MQTT_MISSING = 'the MQTT transport needs the "mqtt" package (npm install mqtt)';

/** mqtt is an optional peer dependency, loaded only when an MQTT transport is used. */
function loadMqtt(): typeof import('mqtt') {
  try {
    return require('mqtt');
  } catch (err) {
    const error = new Error(MQTT_MISSING);
    (error as Error & { cause?: unknown }).cause = err;
    throw error;
  }
}
const SESSION_EXPIRY_SEC = 86_400;
const RECONNECT_MS = 1_000;
const CONNECT_TIMEOUT_MS = 10_000;

type Handler = (msg: InboundMessage) => void;

export interface SessionOptions {
  will?: LinkWill;
  onRestored?: () => void;
}

const DEFAULT_PORT = { mqtt: 1883, tcp: 1883, mqtts: 8883, ssl: 8883, ws: 80, wss: 443 } as const;
type ServerProtocol = keyof typeof DEFAULT_PORT;

const splitUrls = (url: string) => url.split(',').map((u) => u.trim()).filter(Boolean);

/**
 * The brokers in a comma-separated URL list, for mqtt.js to fail over across; none for a single URL.
 * mqtt.js keeps one path for every broker, so a list whose paths differ throws.
 */
export function mqttServers(url: string): IClientOptions['servers'] {
  const urls = splitUrls(url);
  if (urls.length < 2) return undefined;
  const parsed = urls.map((u) => new URL(u));
  // Only ws and wss parse an empty path as '/'.
  const pathOf = (u: URL) => (u.pathname || '/') + u.search;
  const other = parsed.find((u) => pathOf(u) !== pathOf(parsed[0]));
  if (other) throw new Error(`MQTT broker list ${url} mixes paths (${pathOf(parsed[0])} and ${pathOf(other)}); every broker in a list shares one path`);
  return parsed.map((u) => {
    const protocol = u.protocol.replace(':', '') as ServerProtocol;
    if (!(protocol in DEFAULT_PORT)) throw new Error(`MQTT broker list ${url} has an unsupported scheme "${protocol}"`);
    // URL keeps the brackets of an IPv6 host; a socket wants it bare.
    return { host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || DEFAULT_PORT[protocol], protocol };
  });
}

/** TLS options for how far the broker's certificate is checked. */
function verifyOptions(verify: MqttEndpoint['verifyServer']): Partial<IClientOptions> {
  if (verify === 'none') return { rejectUnauthorized: false };
  // Signed by the CA, issued to any name (a device's certificate often names its serial, not its address).
  // mqtt.js hands its options to tls.connect, whose checkServerIdentity its types leave out.
  if (verify === 'chain') return { checkServerIdentity: () => undefined } as Partial<IClientOptions>;
  return {};
}

/** Client options for one identity; `{clientId}` in a path or username picks that identity's credentials. */
export function mqttOptions(endpoint: MqttEndpoint, clientId: string, will?: LinkWill): IClientOptions {
  const fill = (value?: string) => value?.split('{clientId}').join(clientId);
  const file = (path?: string) => (path ? readFileSync(fill(path)!) : undefined);
  return {
    clientId,
    protocolVersion: endpoint.protocolVersion,
    clean: endpoint.clean ?? false,
    ...(endpoint.protocolVersion === 5 && !endpoint.clean ? { properties: { sessionExpiryInterval: SESSION_EXPIRY_SEC } } : {}),
    servers: mqttServers(endpoint.url),
    ...verifyOptions(endpoint.verifyServer),
    ca: file(endpoint.caFile),
    cert: file(endpoint.certFile),
    key: file(endpoint.keyFile),
    username: fill(endpoint.username),
    password: endpoint.password,
    reconnectPeriod: RECONNECT_MS,
    connectTimeout: CONNECT_TIMEOUT_MS,
    will: will ? { topic: will.topic, payload: Buffer.from(will.payload), qos: 1, retain: will.retain } : undefined,
  };
}

/** MQTT 5 subscribes retain-as-published, so a live message keeps its publisher's retain flag. */
export function subscribeOptions(protocolVersion?: number): { qos: 1; rap?: true } {
  return protocolVersion === 5 ? { qos: 1, rap: true } : { qos: 1 };
}

/** The publisher's retain flag; unknown under MQTT 3.1.1, where every live message arrives unretained. */
export function retainedFlag(protocolVersion: number | undefined, retain: boolean): boolean | undefined {
  return protocolVersion === 5 || retain ? retain : undefined;
}

export class MqttSession {
  private handlers: { filter: string; handler: Handler }[] = [];
  private held: InboundMessage[] = [];

  private constructor(readonly client: MqttClient) {
    client.on('message', (topic, payload, packet) => {
      this.route({ topic, payload: payload.toString(), retained: retainedFlag(client.options.protocolVersion, packet.retain), deliveries: packet.dup ? 2 : 1 });
    });
  }

  /**
   * Connect and wait for the broker's acknowledgement. A single broker rejects on its first refusal;
   * a list rejects once every broker has been tried, mqtt.js moving to the next on each attempt.
   */
  static open(endpoint: MqttEndpoint, clientId: string, opts: SessionOptions = {}): Promise<MqttSession> {
    const urls = splitUrls(endpoint.url);
    const client = loadMqtt().connect(urls[0], mqttOptions(endpoint, clientId, opts.will));
    const session = new MqttSession(client);
    return new Promise((resolve, reject) => {
      let attempts = 0;
      let last: Error | undefined;
      const fail = () => {
        client.off('error', onError);
        client.off('close', onClose);
        client.on('error', () => undefined);
        client.end(true);
        reject(new Error(`MQTT ${clientId} could not connect to ${endpoint.url}: ${last?.message ?? 'connection closed'}`));
      };
      const onError = (err: Error) => {
        last = err;
        if (urls.length === 1) fail();
      };
      const onClose = () => {
        if (++attempts >= urls.length) fail();
      };
      client.on('error', onError);
      client.on('close', onClose);
      client.once('connect', () => {
        client.off('error', onError);
        client.off('close', onClose);
        client.on('error', () => undefined);
        client.on('connect', () => opts.onRestored?.());
        resolve(session);
      });
    });
  }

  get connected(): boolean {
    return this.client.connected;
  }

  /** Called with true on each reconnect and false each time the connection closes. */
  onStatus(listener: (up: boolean) => void): void {
    this.client.on('connect', () => listener(true));
    this.client.on('close', () => listener(false));
  }

  async subscribe(filter: string, handler: Handler): Promise<void> {
    this.handlers.push({ filter, handler });
    const ready = this.held.filter((m) => topicMatches(filter, m.topic));
    this.held = this.held.filter((m) => !topicMatches(filter, m.topic));
    await this.client.subscribeAsync(filter, subscribeOptions(this.client.options.protocolVersion));
    for (const m of ready) handler(m);
  }

  /** Stop the broker sending the filter to this session, and forget its handler. */
  async unsubscribe(filter: string): Promise<void> {
    this.handlers = this.handlers.filter((h) => h.filter !== filter);
    await this.client.unsubscribeAsync(filter);
  }

  async publish(topic: string, payload: string, qos: 0 | 1, retain = false): Promise<void> {
    await this.client.publishAsync(topic, payload, { qos, retain });
  }

  /** Retained messages under `filter`, as the broker sends them on subscribe. */
  async retained(filter: string, settleMs = 250): Promise<InboundMessage[]> {
    const seen: InboundMessage[] = [];
    const collect = (topic: string, payload: Buffer, packet: { retain: boolean }) => {
      if (packet.retain && topicMatches(filter, topic)) seen.push({ topic, payload: payload.toString(), retained: true, deliveries: 1 });
    };
    this.client.on('message', collect);
    try {
      await this.client.subscribeAsync(filter, { qos: 1 });
      await new Promise((r) => setTimeout(r, settleMs));
      await this.client.unsubscribeAsync(filter);
    } finally {
      this.client.off('message', collect);
    }
    return seen;
  }

  /** Graceful sends DISCONNECT, so the broker drops the will; otherwise the socket just closes. */
  async close(graceful: boolean): Promise<void> {
    if (graceful) await this.client.endAsync(false);
    else this.client.end(true);
  }

  private route(msg: InboundMessage): void {
    const matching = this.handlers.filter((h) => topicMatches(h.filter, msg.topic));
    if (matching.length) {
      for (const h of matching) h.handler(msg);
      return;
    }
    this.held.push(msg);
    if (this.held.length > HELD_LIMIT) this.held.shift();
  }
}
