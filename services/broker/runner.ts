import { loggerRegistry } from '../../lib/logger';
import type { LTClient } from '../../sdk';
import type { BrokerPass, BrokerWake } from '../../types/broker';

import { Backoff } from './backoff';
import type { ResolvedBroker } from './config';
import { BROKER_LOG, BROKER_STATE, BROKER_WAKE } from './constants';
import type { BrokerSnapshot } from './status';
import { Wake } from './wake';

export interface RunnerDeps {
  lt: LTClient;
  /** Call `onEvent` on each escalation event for the roles; returns the unsubscribe. */
  subscribe: (roles: string[], onEvent: () => void) => () => void;
  report: (name: string, snapshot: BrokerSnapshot, opts?: { now?: boolean }) => void;
  /** A pass ignored its abort through a second timeout. */
  onStuck: (name: string) => void;
}

type Outcome = { ok: true; pass: BrokerPass | void } | { ok: false; error: Error; stuck?: boolean };

const TIMED_OUT = Symbol('timed-out');

/**
 * One broker's loop on the container that holds the lock: one pass at a time,
 * each bounded by the timeout, a failed pass followed by a backoff wait and
 * every other pass by the wake that comes first.
 */
export class BrokerRunner {
  private readonly wake: Wake;
  private readonly backoff: Backoff;
  private readonly life = new AbortController();
  private unsubscribe?: () => void;
  private loop?: Promise<void>;
  private inFlight?: Promise<unknown>;
  private endSleep?: () => void;
  private lastPassAt: Date | null = null;
  private lastOkAt: Date | null = null;
  private lastError: string | null = null;
  private failures = 0;
  private counts: Record<string, number> = {};

  constructor(private readonly broker: ResolvedBroker, private readonly deps: RunnerDeps) {
    this.wake = new Wake(broker.minGapMs);
    this.backoff = new Backoff(broker.backoffMinMs, broker.backoffMaxMs);
  }

  start(): void {
    if (this.loop) return;
    if (this.broker.roles.length) {
      this.unsubscribe = this.deps.subscribe(this.broker.roles, () => this.wake.ask(BROKER_WAKE.EVENT));
    }
    this.loop = this.runLoop();
  }

  /** End the loop and wait for a pass in flight, up to the timeout. */
  async stop(): Promise<void> {
    this.abandon();
    if (this.loop) await raceTimeout(this.loop, this.broker.timeoutMs);
  }

  /** End the loop without waiting; the pass still in flight, if any. */
  abandon(): Promise<unknown> | undefined {
    this.life.abort();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.wake.cancel();
    this.endSleep?.();
    return this.inFlight;
  }

  private get stopped(): boolean {
    return this.life.signal.aborted;
  }

  private async runLoop(): Promise<void> {
    let wokenBy: BrokerWake | null = BROKER_WAKE.START;
    let first = true;
    while (wokenBy && !this.stopped) {
      this.wake.markStart();
      this.report(BROKER_STATE.RUNNING, first);
      first = false;
      const outcome = await this.runPass(wokenBy);
      if (this.stopped) return;
      this.lastPassAt = new Date();
      if (outcome.ok) wokenBy = await this.afterGoodPass(outcome.pass);
      else if (outcome.stuck) return;
      else wokenBy = await this.afterFailedPass(outcome.error);
    }
  }

  private async afterGoodPass(pass: BrokerPass | void): Promise<BrokerWake | null> {
    const recovered = this.failures > 0;
    this.backoff.reset();
    this.failures = 0;
    this.lastError = null;
    this.lastOkAt = this.lastPassAt;
    this.counts = pass?.counts ?? {};
    loggerRegistry.debug(BROKER_LOG.PASS_OK, { broker: this.broker.name, counts: this.counts });
    if (pass?.again) this.wake.ask(BROKER_WAKE.AGAIN);
    this.report(BROKER_STATE.WAITING, recovered);
    return this.wake.next(this.broker.everyMs);
  }

  private async afterFailedPass(error: Error): Promise<BrokerWake | null> {
    const entering = this.failures === 0;
    this.failures += 1;
    this.lastError = error.message;
    const waitMs = this.backoff.next();
    loggerRegistry.warn(BROKER_LOG.PASS_FAILED, {
      broker: this.broker.name, error: error.message, consecutive_failures: this.failures, retry_in_ms: waitMs,
    });
    this.report(BROKER_STATE.BACKING_OFF, entering);
    await this.sleepUnlessStopped(waitMs);
    return this.stopped ? null : BROKER_WAKE.RETRY;
  }

  /** Run one pass, aborting it at the timeout; a pass that outlives a second timeout is stuck. */
  private async runPass(wokenBy: BrokerWake): Promise<Outcome> {
    const { name, timeoutMs } = this.broker;
    const abort = new AbortController();
    const onStop = () => abort.abort();
    this.life.signal.addEventListener('abort', onStop, { once: true });
    const pass = Promise.resolve().then(() =>
      this.broker.run({ name, lt: this.deps.lt, signal: abort.signal, logger: loggerRegistry, wokenBy }),
    );
    const settled: Promise<Outcome> = pass.then(
      (result) => ({ ok: true, pass: result }),
      (err) => ({ ok: false, error: err instanceof Error ? err : new Error(String(err)) }),
    );
    this.inFlight = settled;
    try {
      const first = await raceTimeout(settled, timeoutMs);
      if (first !== TIMED_OUT) return first;
      abort.abort();
      loggerRegistry.warn(BROKER_LOG.PASS_TIMED_OUT, { broker: name, timeout_ms: timeoutMs });
      const second = await raceTimeout(settled, timeoutMs);
      const error = new Error(`pass timed out after ${timeoutMs}ms`);
      if (second !== TIMED_OUT) return { ok: false, error };
      if (!this.stopped) {
        loggerRegistry.error(BROKER_LOG.PASS_STUCK, { broker: name, timeout_ms: timeoutMs });
        this.deps.onStuck(name);
      }
      return { ok: false, error, stuck: true };
    } finally {
      this.life.signal.removeEventListener('abort', onStop);
      void settled.then(() => {
        if (this.inFlight === settled) this.inFlight = undefined;
      });
    }
  }

  private report(state: BrokerSnapshot['state'], now: boolean): void {
    this.deps.report(
      this.broker.name,
      {
        state,
        roles: this.broker.roles,
        governs: this.broker.governs,
        lastPassAt: this.lastPassAt,
        lastOkAt: this.lastOkAt,
        lastError: this.lastError,
        consecutiveFailures: this.failures,
        counts: this.counts,
      },
      { now },
    );
  }

  private sleepUnlessStopped(ms: number): Promise<void> {
    if (this.stopped) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.endSleep?.(), ms);
      this.endSleep = () => {
        clearTimeout(timer);
        this.endSleep = undefined;
        resolve();
      };
    });
  }
}

async function raceTimeout<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
