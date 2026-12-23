import type { BrokerPass, BrokerPassResult, BrokerWake } from '../../types/broker';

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
