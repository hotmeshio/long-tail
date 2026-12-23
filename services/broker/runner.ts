import { loggerRegistry } from '../../lib/logger';
import type { LTClient } from '../../sdk';
import type { BrokerPass, BrokerPassResult, BrokerWake } from '../../types/broker';

import { Backoff } from './backoff';
import type { ResolvedBroker } from './config';
import { BROKER_LOG, BROKER_STATE, BROKER_WAKE } from './constants';
import { clonePosition, passResult, raceTimeout, TIMED_OUT, type Outcome } from './pass';
import type { BrokerSnapshot } from './status';
import { Wake, type PassWaiter } from './wake';

/** The position this runner starts from, and the save fenced to the term its holder claimed. */
export interface RunnerPosition {
  value: unknown | null;
  /** False when the term has moved on and nothing was written. */
  save: (value: unknown) => Promise<boolean>;
}

export interface RunnerDeps {
  lt: LTClient;
  /** Call `onEvent` on each escalation event for the roles; returns the unsubscribe. */
  subscribe: (roles: string[], onEvent: () => void) => () => void;
  report: (name: string, snapshot: BrokerSnapshot, opts?: { now?: boolean }) => void;
  /** A pass ignored its abort through a second timeout. */
  onStuck: (name: string) => void;
  /** A save found the term moved on: another holder or a reset owns the position now. */
  onDeposed: (name: string) => void;
  position?: RunnerPosition;
}

/** A pass asked for by a caller, and how to stop waiting for it. */
export interface PassDemand {
  result: Promise<BrokerPassResult>;
  cancel: () => void;
}

/**
 * One broker's loop on the container that holds the lock: one pass at a time,
 * each bounded by the timeout, a failed pass followed by a backoff wait and
 * every other pass by the wake that comes first.
 */
export class BrokerRunner {
  private readonly wake: Wake;
  private readonly backoff: Backoff;
  /** The growing wait while passes find nothing; null when `rest` is unset. */
  private readonly quiet: Backoff | null;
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
  private lastWokenBy: BrokerWake | null = null;
  private position: unknown | null;
  private answering: PassWaiter[] = [];

  constructor(private readonly broker: ResolvedBroker, private readonly deps: RunnerDeps) {
    this.wake = new Wake(broker.minGapMs);
    this.backoff = new Backoff(broker.backoffMinMs, broker.backoffMaxMs);
    this.quiet = broker.restMs ? new Backoff(broker.everyMs, broker.restMs) : null;
    this.position = clonePosition(deps.position?.value ?? null);
  }

  get name(): string {
    return this.broker.name;
  }

  start(): void {
    if (this.loop) return;
    if (this.broker.roles.length) {
      this.unsubscribe = this.deps.subscribe(this.broker.roles, () => this.ask(BROKER_WAKE.EVENT));
    }
    this.loop = this.runLoop();
  }

  /** Ask for a pass soon: it folds under `minGap`, and a long rest starts over. */
  askWake(): void {
    this.ask(BROKER_WAKE.WAKE);
  }

  /** Ask for a pass and wait for the result of the first one that starts after the ask. */
  demandPass(): PassDemand {
    if (this.stopped) return { result: Promise.reject(this.stoppedError()), cancel: () => undefined };
    let waiter!: PassWaiter;
    const result = new Promise<BrokerPassResult>((resolve, reject) => {
      waiter = { resolve, reject };
    });
    this.ask(BROKER_WAKE.WAKE, waiter);
    return {
      result,
      cancel: () => {
        this.wake.drop(waiter);
        this.answering = this.answering.filter((w) => w !== waiter);
      },
    };
  }

  /** End the loop and wait for a pass in flight, up to the timeout. */
  async stop(): Promise<void> {
    this.abandon();
    if (this.loop) await raceTimeout(this.loop, this.broker.timeoutMs);
  }

  /** End the loop without waiting; the pass still in flight, if any. Every caller waiting on a pass is refused. */
  abandon(): Promise<unknown> | undefined {
    this.life.abort();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    const waiting = [...this.answering, ...this.wake.cancel()];
    this.answering = [];
    for (const waiter of waiting) waiter.reject(this.stoppedError());
    this.endSleep?.();
    return this.inFlight;
  }

  private get stopped(): boolean {
    return this.life.signal.aborted;
  }

  private stoppedError(): Error {
    return new Error(`broker "${this.broker.name}" stopped running on this container`);
  }

  private ask(reason: Extract<BrokerWake, 'event' | 'wake'>, waiter?: PassWaiter): void {
    this.quiet?.reset();
    this.wake.ask(reason, waiter);
  }

  private async runLoop(): Promise<void> {
    let wokenBy: BrokerWake | null = BROKER_WAKE.START;
    let first = true;
    while (wokenBy && !this.stopped) {
      this.answering = this.wake.markStart();
      this.lastWokenBy = wokenBy;
      this.report(BROKER_STATE.RUNNING, first);
      first = false;
      const outcome = await this.runPass(wokenBy);
      if (this.stopped) return;
      this.lastPassAt = new Date();
      this.answer(wokenBy, outcome);
      if (outcome.ok) wokenBy = await this.afterGoodPass(outcome.pass);
      else if (outcome.stuck) return;
      else wokenBy = await this.afterFailedPass(outcome.error);
    }
  }

  private answer(wokenBy: BrokerWake, outcome: Outcome): void {
    const result = passResult(this.broker.name, wokenBy, outcome, this.position);
    for (const waiter of this.answering) waiter.resolve(result);
    this.answering = [];
  }

  /** The next wait after a good pass: `every`, or longer while passes find nothing and `rest` is set. */
  private restMs(pass: BrokerPass | void): number {
    if (!this.quiet) return this.broker.everyMs;
    if (pass?.idle) return this.quiet.next();
    this.quiet.reset();
    return this.broker.everyMs;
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
    return this.wake.next(this.restMs(pass));
  }

  private async afterFailedPass(error: Error): Promise<BrokerWake | null> {
    const entering = this.failures === 0;
    this.quiet?.reset();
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
    const pass = Promise.resolve()
      .then(() => this.broker.run({
        name, lt: this.deps.lt, signal: abort.signal, logger: loggerRegistry, wokenBy,
        position: clonePosition(this.position),
        savePosition: (value) => this.savePosition(value),
      }))
      .then(async (result) => {
        // A pass already aborted reports a failure, so its returned position is not kept.
        if (result && result.position !== undefined && !abort.signal.aborted) await this.savePosition(result.position);
        return result;
      });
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

  /** Save under this holder's term; memory follows only a save that landed. */
  private async savePosition(value: unknown): Promise<void> {
    const { name } = this.broker;
    const store = this.deps.position;
    if (!store) throw new Error(`broker "${name}" has no position store on this runner`);
    if (!(await store.save(value))) {
      loggerRegistry.warn(BROKER_LOG.DEPOSED, { broker: name });
      this.deps.onDeposed(name);
      throw new Error(`broker "${name}" no longer holds its term; position not saved`);
    }
    this.position = clonePosition(value);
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
        wokenBy: this.lastWokenBy,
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
