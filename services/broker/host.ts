import type { PoolClient } from 'pg';

import { getPool } from '../../lib/db';
import { SessionLock } from '../../lib/leadership/session-lock';
import { loggerRegistry } from '../../lib/logger';
import type { LTClient } from '../../sdk';
import type { BrokerPassResult, LTBrokerConfig } from '../../types/broker';

import type { ResolvedBroker } from './config';
import { BROKER_LOCK_CLASS, BROKER_LOCK_OBJECT, BROKER_LOG, BROKER_SIGNAL, BROKER_SIGNAL_CHANNEL } from './constants';
import { BrokerRequestError } from './errors';
import { raceTimeout, TIMED_OUT } from './pass';
import { claimBrokerTerms, saveBrokerPosition, type BrokerTerm } from './position';
import { BrokerRunner } from './runner';
import { parseSignal } from './signal';
import { BrokerStatusWriter, clearHolderStatus, pruneBrokerStatus } from './status';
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
  private readonly onLead = new Set<() => void>();
  private runners: BrokerRunner[] = [];
  private writer?: BrokerStatusWriter;
  private stopped = false;
  /** This turn is ending; lead() starts no runners. */
  private standingDown = false;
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
    this.lock = new SessionLock(LOCK_STATEMENT, {
      connect: () => this.connect(),
      retryMs: opts.retryMs,
      listen: { channel: BROKER_SIGNAL_CHANNEL, onNotify: (payload) => this.onSignal(payload) },
    });
  }

  /**
   * One pass of a broker on this container, and its result. `waitMs` bounds
   * the whole call: waiting to lead, then waiting for the pass.
   */
  async runPass(name: string, waitMs: number): Promise<BrokerPassResult> {
    const deadline = performance.now() + waitMs;
    const runner = await this.leadingRunner(name, waitMs);
    if (!runner) throw new BrokerRequestError(409, `this container does not hold the broker lock, so it cannot run "${name}"`);
    const demand = runner.demandPass();
    void demand.result.catch(() => undefined);
    let settled: BrokerPassResult | typeof TIMED_OUT;
    try {
      settled = await raceTimeout(demand.result, Math.max(0, deadline - performance.now()));
    } catch (err) {
      throw new BrokerRequestError(409, (err as Error).message, { cause: err });
    }
    if (settled !== TIMED_OUT) return settled;
    demand.cancel();
    throw new BrokerRequestError(504, `broker "${name}" did not finish a pass within ${waitMs}ms`);
  }

  start(): void {
    this.contending = this.lock.run(() => this.lead(), (err) => this.lose(err));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.endWait?.();
    const leading = this.runners.length > 0;
    await Promise.all(this.runners.map((runner) => runner.stop()));
    this.runners = [];
    // A write still in flight would otherwise land after the rows are cleared.
    await this.writer?.close();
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

  private async leadingRunner(name: string, waitMs: number): Promise<BrokerRunner | undefined> {
    const find = () => this.runners.find((r) => r.name === name);
    if (find()) return find();
    let notify!: () => void;
    const led = new Promise<void>((resolve) => {
      notify = resolve;
    });
    this.onLead.add(notify);
    try {
      await raceTimeout(led, waitMs);
    } finally {
      this.onLead.delete(notify);
    }
    return find();
  }

  /** A signal sent to the holder: `wake:<name>` asks for a pass, `reset:<name>` re-leads to pick up a new position. */
  private onSignal(payload: string): void {
    const signal = parseSignal(payload);
    if (!signal || !this.names.includes(signal.name)) return;
    if (signal.kind === BROKER_SIGNAL.WAKE) {
      this.runners.find((r) => r.name === signal.name)?.askWake();
    } else if (signal.kind === BROKER_SIGNAL.RESET) {
      // Heard while lead() runs too: its claim may hold the position from before the reset.
      loggerRegistry.info(BROKER_LOG.POSITION_RESET, { broker: signal.name, holder: this.opts.holder });
      this.standDown(`broker "${signal.name}" position was reset`);
    }
  }

  private standDown(reason: string): void {
    this.standingDown = true;
    this.lock.relinquish(reason);
  }

  private async lead(): Promise<void> {
    const { holder } = this.opts;
    this.standingDown = false;
    loggerRegistry.info(BROKER_LOG.LEADER_ACQUIRED, { holder, brokers: this.names });
    await pruneBrokerStatus(this.names).catch((err) => {
      loggerRegistry.warn(BROKER_LOG.STATUS_WRITE_FAILED, { error: (err as Error).message });
    });
    const terms = await this.claimTerms();
    // stop() came while this container was taking the lock, or a reset came before its runners.
    if (this.stopped || this.standingDown) return;
    const writer = new BrokerStatusWriter(holder, this.opts.statusGapMs);
    this.writer = writer;
    this.runners = this.brokers.map((broker) => {
      const claimed = terms.get(broker.name) as BrokerTerm;
      return new BrokerRunner(broker, {
        lt: this.clients.get(broker.name) as LTClient,
        subscribe: this.opts.subscribe ?? subscribeRoles,
        report: (name, snapshot, o) => writer.report(name, snapshot, o),
        onStuck: (name) => this.standDown(`broker "${name}" pass is stuck`),
        onDeposed: (name) => this.standDown(`broker "${name}" lost its term`),
        position: {
          value: claimed.position,
          save: (value) => saveBrokerPosition(broker.name, claimed.term, value, holder),
        },
      });
    });
    for (const runner of this.runners) runner.start();
    for (const notify of this.onLead) notify();
  }

  /** Without a term no save can be fenced, so a failure ends the turn, and is logged since no runner reports it. */
  private async claimTerms(): Promise<Map<string, BrokerTerm>> {
    try {
      const terms = await claimBrokerTerms(this.names);
      const missing = this.names.filter((name) => !terms.has(name));
      if (missing.length) throw new Error(`no term claimed for ${missing.map((n) => `"${n}"`).join(', ')}`);
      return terms;
    } catch (err) {
      loggerRegistry.error(BROKER_LOG.TERM_CLAIM_FAILED, { holder: this.opts.holder, error: (err as Error).message });
      throw err;
    }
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
    void this.writer?.close();
    this.writer = undefined;
  }
}
