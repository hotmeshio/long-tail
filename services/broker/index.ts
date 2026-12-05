import { hostname } from 'os';

import type { PoolClient } from 'pg';

import { getPool } from '../../lib/db';
import { SessionLock } from '../../lib/leadership/session-lock';
import { loggerRegistry } from '../../lib/logger';
import type { LTClient } from '../../sdk';
import type { BrokerStatus, LTBrokerConfig } from '../../types/broker';

import { ensureBrokerBots } from './bots';
import { resolveBrokers, type ResolvedBroker } from './config';
import { BROKER_LOCK_CLASS, BROKER_LOCK_OBJECT, BROKER_LOG } from './constants';
import { BrokerRunner } from './runner';
import { BrokerStatusWriter, clearHolderStatus, listBrokerStatus, pruneBrokerStatus } from './status';
import { subscribeRoles } from './wake';

export interface StartBrokersInput {
  brokers?: LTBrokerConfig[];
  /** A container that only reads runs no broker. */
  readonly?: boolean;
  /** A client bound to a broker's bot. */
  clientFor: (botId: string) => LTClient;
  /** A dedicated connection for the lock; the shared pool's by default. */
  connect?: () => Promise<PoolClient>;
  retryMs?: number;
  holder?: string;
  statusGapMs?: number;
  subscribe?: (roles: string[], onEvent: () => void) => () => void;
}

const LOCK_STATEMENT = {
  lock: 'SELECT pg_advisory_lock($1::int, $2::int)',
  unlock: 'SELECT pg_advisory_unlock($1::int, $2::int)',
  values: [BROKER_LOCK_CLASS, BROKER_LOCK_OBJECT],
};

/**
 * The brokers one container declares. Every container contends for one
 * session lock; the holder runs every broker, and the rest wait on the server.
 */
export class BrokerHost {
  private readonly lock: SessionLock;
  private readonly unsettled = new Set<Promise<unknown>>();
  private runners: BrokerRunner[] = [];
  private writer?: BrokerStatusWriter;
  private contending?: Promise<void>;
  private endWait?: () => void;
  private readonly stopping = new Promise<void>((resolve) => {
    this.endWait = resolve;
  });

  constructor(
    private readonly brokers: ResolvedBroker[],
    private readonly clients: Map<string, LTClient>,
    private readonly opts: Omit<StartBrokersInput, 'brokers' | 'readonly' | 'clientFor'> & { holder: string },
  ) {
    this.lock = new SessionLock(LOCK_STATEMENT, { connect: () => this.connect(), retryMs: opts.retryMs });
  }

  start(): void {
    this.contending = this.lock.run(() => this.lead(), (err) => this.lose(err));
  }

  async stop(): Promise<void> {
    this.endWait?.();
    const leading = this.runners.length > 0;
    await Promise.all(this.runners.map((runner) => runner.stop()));
    this.runners = [];
    this.writer?.close();
    this.writer = undefined;
    if (leading) {
      await clearHolderStatus(this.opts.holder, this.names).catch(() => {});
      loggerRegistry.info(BROKER_LOG.LEADER_RELEASED, { holder: this.opts.holder, reason: 'stopped' });
    }
    await this.lock.stop();
    await this.contending;
  }

  private get names(): string[] {
    return this.brokers.map((b) => b.name);
  }

  /** A pass that outlived its abort still runs here, so this container waits for it before contending. */
  private async connect(): Promise<PoolClient> {
    await Promise.race([Promise.allSettled([...this.unsettled]), this.stopping]);
    return this.opts.connect ? this.opts.connect() : getPool().connect();
  }

  private async lead(): Promise<void> {
    const { holder } = this.opts;
    loggerRegistry.info(BROKER_LOG.LEADER_ACQUIRED, { holder, brokers: this.names });
    await pruneBrokerStatus(this.names).catch((err) => {
      loggerRegistry.warn(BROKER_LOG.STATUS_WRITE_FAILED, { error: (err as Error).message });
    });
    const writer = new BrokerStatusWriter(holder, this.opts.statusGapMs);
    this.writer = writer;
    this.runners = this.brokers.map((broker) => new BrokerRunner(broker, {
      lt: this.clients.get(broker.name) as LTClient,
      subscribe: this.opts.subscribe ?? subscribeRoles,
      report: (name, snapshot, o) => writer.report(name, snapshot, o),
      onStuck: (name) => this.lock.relinquish(`broker "${name}" pass is stuck`),
    }));
    for (const runner of this.runners) runner.start();
  }

  private async lose(err: Error): Promise<void> {
    if (!this.runners.length) return;
    loggerRegistry.warn(BROKER_LOG.LEADER_RELEASED, { holder: this.opts.holder, reason: err.message });
    for (const runner of this.runners) {
      const pass = runner.abandon();
      if (pass) {
        this.unsettled.add(pass);
        void pass.finally(() => this.unsettled.delete(pass));
      }
    }
    this.runners = [];
    this.writer?.close();
    this.writer = undefined;
  }
}

let host: BrokerHost | null = null;
let declared = 0;

/**
 * Start the declared brokers. Resolves once each broker's bot exists and the
 * container is contending for the lock; null when it declares none or only reads.
 */
export async function startBrokers(input: StartBrokersInput): Promise<BrokerHost | null> {
  const { brokers: configs, readonly, clientFor, ...opts } = input;
  if (!configs?.length) return null;
  declared = configs.length;
  if (readonly) return null;
  if (host) throw new Error('brokers are already started');
  const brokers = resolveBrokers(configs);
  const bots = await ensureBrokerBots(brokers);
  const clients = new Map(brokers.map((b) => [b.name, clientFor(bots.get(b.name) as string)]));
  host = new BrokerHost(brokers, clients, { ...opts, holder: opts.holder ?? `${hostname()}:${process.pid}` });
  host.start();
  return host;
}

export async function stopBrokers(): Promise<void> {
  const current = host;
  host = null;
  declared = 0;
  await current?.stop();
}

/** How many brokers this container's start config declares. */
export function declaredBrokerCount(): number {
  return declared;
}

export function listBrokers(): Promise<BrokerStatus[]> {
  return listBrokerStatus();
}

export { BROKER_LOG, BROKER_STATE, BROKER_WAKE } from './constants';
