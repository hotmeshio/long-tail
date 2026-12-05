import { eventRegistry } from '../../lib/events';
import { CallbackEventAdapter } from '../../lib/events/callback';
import { sanitizeSubjectToken } from '../../lib/events/matching';
import type { BrokerWake } from '../../types/broker';

import { BROKER_WAKE } from './constants';

type Ask = Extract<BrokerWake, 'event' | 'again'>;

/**
 * When the next pass starts. Asks (an event, `again`) are throttled on the
 * trailing edge: passes start at least `minGapMs` apart, and every ask inside
 * the gap or during a pass folds into the one pass that follows. With no ask,
 * the interval starts it.
 */
export class Wake {
  private pending: Ask | null = null;
  private lastStart = Number.NEGATIVE_INFINITY;
  private timer?: ReturnType<typeof setTimeout>;
  private settle?: (reason: BrokerWake | null) => void;

  constructor(private readonly minGapMs: number, private readonly now: () => number = () => performance.now()) {}

  /** A pass is starting: the gap counts from here, and this pass answers every ask made before it. */
  markStart(): void {
    this.lastStart = this.now();
    this.pending = null;
  }

  /** Ask for a pass. An event outranks `again` as the reason reported. */
  ask(reason: Ask): void {
    if (this.pending !== BROKER_WAKE.EVENT) this.pending = reason;
    if (this.settle) this.arm(this.gapLeft(), () => this.take());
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

  /** End a wait in progress and drop what was asked. */
  cancel(): void {
    this.pending = null;
    this.settle?.(null);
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
