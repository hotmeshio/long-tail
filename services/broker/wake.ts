import { eventRegistry } from '../../lib/events';
import { CallbackEventAdapter } from '../../lib/events/callback';
import { sanitizeSubjectToken } from '../../lib/events/matching';
import type { BrokerPassResult, BrokerWake } from '../../types/broker';

import { BROKER_WAKE } from './constants';

type Ask = Extract<BrokerWake, 'event' | 'again' | 'wake'>;

/** The reason reported when asks fold: a wake outranks an event, an event outranks `again`. */
const RANK: Record<Ask, number> = { again: 1, event: 2, wake: 3 };

/** A caller waiting for the pass that answers its ask. */
export interface PassWaiter {
  resolve: (result: BrokerPassResult) => void;
  reject: (err: Error) => void;
}

/**
 * When the next pass starts. Asks (an event, `again`, a wake) are throttled on
 * the trailing edge: passes start at least `minGapMs` apart, and every ask
 * inside the gap or during a pass folds into the one pass that follows. With
 * no ask, the interval starts it. A waiter on an ask is answered by the first
 * pass that starts after it.
 */
export class Wake {
  private pending: Ask | null = null;
  private waiters: PassWaiter[] = [];
  private lastStart = Number.NEGATIVE_INFINITY;
  private timer?: ReturnType<typeof setTimeout>;
  private settle?: (reason: BrokerWake | null) => void;

  constructor(private readonly minGapMs: number, private readonly now: () => number = () => performance.now()) {}

  /** A pass is starting: the gap counts from here, and this pass answers every ask made before it. Returns its waiters. */
  markStart(): PassWaiter[] {
    this.lastStart = this.now();
    this.pending = null;
    const answering = this.waiters;
    this.waiters = [];
    return answering;
  }

  /** Ask for a pass, optionally waiting for its result. */
  ask(reason: Ask, waiter?: PassWaiter): void {
    if (!this.pending || RANK[reason] > RANK[this.pending]) this.pending = reason;
    if (waiter) this.waiters.push(waiter);
    if (this.settle) this.arm(this.gapLeft(), () => this.take());
  }

  /** Stop waiting: the waiter is dropped if no pass has taken it yet. */
  drop(waiter: PassWaiter): void {
    this.waiters = this.waiters.filter((w) => w !== waiter);
  }

  /** Resolves with why the next pass runs, or null once cancelled. */
  next(everyMs: number): Promise<BrokerWake | null> {
    return new Promise((resolve) => {
      this.settle = (reason) => {
        clearTimeout(this.timer);
        this.timer = undefined;
        this.settle = undefined;
        resolve(reason);
      };
      if (this.pending) this.arm(this.gapLeft(), () => this.take());
      else this.arm(everyMs, () => this.settle?.(BROKER_WAKE.INTERVAL));
    });
  }

  /** End a wait in progress and drop what was asked. Returns the waiters no pass took. */
  cancel(): PassWaiter[] {
    this.pending = null;
    const dropped = this.waiters;
    this.waiters = [];
    this.settle?.(null);
    return dropped;
  }

  private take(): void {
    const reason = this.pending ?? BROKER_WAKE.INTERVAL;
    this.pending = null;
    this.settle?.(reason);
  }

  private gapLeft(): number {
    return Math.max(0, this.lastStart + this.minGapMs - this.now());
  }

  private arm(ms: number, fire: () => void): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(fire, ms);
  }
}

/** Subject pattern for every escalation event on one role. */
export function roleEventPattern(role: string): string {
  return `system.escalation.${sanitizeSubjectToken(role)}.>`;
}

/** Call `onEvent` for each escalation event on any of `roles`; returns the unsubscribe. */
export function subscribeRoles(roles: string[], onEvent: () => void): () => void {
  const callbacks = eventRegistry.getAdapter(CallbackEventAdapter);
  if (!callbacks) return () => {};
  const offs = roles.map((role) => callbacks.on(roleEventPattern(role), onEvent));
  return () => offs.forEach((off) => off());
}
