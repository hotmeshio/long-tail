/**
 * The gateway over plain MQTT, for any broker. The persistent session keeps
 * QoS 1 messages while the gateway is away; there is no stream to replay
 * beyond that, and a message that is not yet actionable is retried in this
 * process. The bus subscribes to its filters and removes the session's
 * subscriptions to the retired ones, which a persistent session would keep.
 */

import type { MqttEndpoint } from '../../../services/machines/config';
import { MqttSession } from './mqtt-session';
import { LocalRedelivery, SerialQueue } from './serial';
import type { Disposition, InboundMessage, MachineBus } from './delivery';

export class MqttMachineBus implements MachineBus {
  private session?: MqttSession;
  private readonly redelivery: LocalRedelivery;

  private readonly filters: string[];

  constructor(
    private readonly endpoint: MqttEndpoint,
    private readonly clientId: string,
    filter: string | string[],
    nakDelayMs = 1_000,
    private readonly retired: string[] = [],
  ) {
    this.filters = Array.isArray(filter) ? filter : [filter];
    this.redelivery = new LocalRedelivery(new SerialQueue(), nakDelayMs);
  }

  async connect(): Promise<void> {
    this.session = await MqttSession.open(this.endpoint, this.clientId);
  }

  async consume(handler: (msg: InboundMessage) => Promise<Disposition>): Promise<void> {
    const session = this.connected();
    const deliver = (msg: InboundMessage) => void this.redelivery.deliver((deliveries) => handler({ ...msg, deliveries }));
    for (const filter of this.filters) await session.subscribe(filter, deliver);
    for (const filter of this.retired.filter((f) => !this.filters.includes(f))) await session.unsubscribe(filter);
  }

  async publish(topic: string, payload: string, opts: { retain?: boolean } = {}): Promise<void> {
    await this.connected().publish(topic, payload, 1, opts.retain ?? false);
  }

  retained(filter: string): Promise<InboundMessage[]> {
    return this.connected().retained(filter);
  }

  /** Stops delivery in this process; the persistent session keeps its subscription, so messages queue for the next gateway. */
  async unsubscribe(): Promise<void> {
    await this.redelivery.stop();
  }

  async close(): Promise<void> {
    await this.redelivery.stop();
    await this.session?.close(true);
  }

  private connected(): MqttSession {
    if (!this.session) throw new Error('MQTT bus used before connect()');
    return this.session;
  }
}
