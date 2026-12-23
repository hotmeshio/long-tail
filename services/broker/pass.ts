import { loggerRegistry } from '../../lib/logger';
import type { BrokerPass, BrokerPassResult, BrokerWake } from '../../types/broker';

import { BROKER_LOG } from './constants';

/** How one pass ended. */
export type Outcome = { ok: true; pass: BrokerPass | void } | { ok: false; error: Error; stuck?: boolean };

export const TIMED_OUT = Symbol('timed-out');

export async function raceTimeout<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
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

/** A copy as the table holds it, so a pass that edits its position in place changes nothing saved. */
export function clonePosition(value: unknown): unknown | null {
  return value === null || value === undefined ? null : JSON.parse(JSON.stringify(value));
}

/** What a caller waiting on a pass receives. */
export function passResult(name: string, wokenBy: BrokerWake, outcome: Outcome, position: unknown | null): BrokerPassResult {
  const pass = outcome.ok ? outcome.pass : undefined;
  return {
    name,
    wokenBy,
    ok: outcome.ok,
    counts: pass?.counts ?? {},
    again: pass?.again === true,
    idle: pass?.idle === true,
    position: clonePosition(position),
    error: outcome.ok ? null : outcome.error.message,
  };
}

export interface BoundedPassOptions {
  broker: string;
  timeoutMs: number;
  /** Aborted when the runner stops; it aborts the pass too, and a stopped runner calls no pass stuck. */
  life: AbortSignal;
  /** Receives the pass as it settles, before any timeout. */
  track: (settled: Promise<Outcome>) => void;
  onStuck: () => void;
}

/** Run one pass, aborting it at the timeout; a pass that outlives a second timeout is stuck. */
export async function runBoundedPass(
  work: (signal: AbortSignal) => Promise<BrokerPass | void>,
  { broker, timeoutMs, life, track, onStuck }: BoundedPassOptions,
): Promise<Outcome> {
  const abort = new AbortController();
  const onStop = () => abort.abort();
  life.addEventListener('abort', onStop, { once: true });
  const settled: Promise<Outcome> = Promise.resolve()
    .then(() => work(abort.signal))
    .then(
      (result) => ({ ok: true, pass: result }),
      (err) => ({ ok: false, error: err instanceof Error ? err : new Error(String(err)) }),
    );
  track(settled);
  try {
    const first = await raceTimeout(settled, timeoutMs);
    if (first !== TIMED_OUT) return first;
    abort.abort();
    loggerRegistry.warn(BROKER_LOG.PASS_TIMED_OUT, { broker, timeout_ms: timeoutMs });
    const second = await raceTimeout(settled, timeoutMs);
    const error = new Error(`pass timed out after ${timeoutMs}ms`);
    if (second !== TIMED_OUT) return { ok: false, error };
    if (!life.aborted) {
      loggerRegistry.error(BROKER_LOG.PASS_STUCK, { broker, timeout_ms: timeoutMs });
      onStuck();
    }
    return { ok: false, error, stuck: true };
  } finally {
    life.removeEventListener('abort', onStop);
  }
}
