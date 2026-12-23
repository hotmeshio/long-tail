import type { LTClient } from '../sdk';
import type { LTLoggerAdapter } from './logger';

/** Why a pass ran. */
export type BrokerWake = 'start' | 'event' | 'interval' | 'again' | 'retry' | 'wake';

export type BrokerState = 'running' | 'waiting' | 'backing-off';

export interface LTBrokerConfig<P = unknown> {
  /** Unique. Names the bot, the status row and the log lines. */
  name: string;
  /** One pass: read, write, return. What it must remember goes in its position. */
  run(ctx: BrokerContext<P>): Promise<BrokerPass<P> | void>;
  /** Roles the broker works. Its bot holds them with read and write over all rows, and events on them wake the loop. */
  roles?: string[];
  /** Longest wait between passes when nothing wakes it. Default '30s'. */
  every?: string;
  /** Wait after a failed pass: doubles from min to max, resets on the first good pass. Default 1s to 1m. */
  backoff?: { min?: string; max?: string };
  /** Longest one pass may run. Default '30s'. */
  timeout?: string;
  /** Shortest time between the starts of two passes. Wakes inside it fold into the one pass that starts when it ends. Default '1s'. */
  minGap?: string;
  /** Longest wait while passes return `idle`. The wait doubles from `every` up to this, and returns to `every` on work or a wake. Unset keeps `every` fixed. */
  rest?: string;
  /** Holders of any of these roles may wake the broker. Admins and role managers always may. */
  wakeRoles?: string[];
  /** External id of the bot the broker acts as. Default `broker-<name>`, created at startup. */
  executeAs?: string;
  /** The fleet the broker governs. Set for a fleet's `governors`; shown with the broker. */
  governs?: { siteId: string; fleetId: string };
}

export interface BrokerContext<P = unknown> {
  name: string;
  /** Client bound to the broker's bot. */
  lt: LTClient;
  /** Aborted at timeout and at shutdown. */
  signal: AbortSignal;
  logger: LTLoggerAdapter;
  wokenBy: BrokerWake;
  /** The last saved position; null until one is saved. Survives a holder handoff. */
  position: P | null;
  /** Save the position now. Throws when the save fails or this container no longer holds the broker. */
  savePosition(value: P): Promise<void>;
}

export interface BrokerPass<P = unknown> {
  /** True asks for another pass after `minGap`: there was more to do than one pass took. */
  again?: boolean;
  /** Free-form counters for the status view, e.g. { matched: 3 }. */
  counts?: Record<string, number>;
  /** True says the pass found nothing; with `rest` set, the next wait grows. */
  idle?: boolean;
  /** Saved after the pass, as `savePosition` would. A failed save fails the pass. */
  position?: P;
}

/** What one pass did, for a caller that asked for it with `runPass`. */
export interface BrokerPassResult {
  name: string;
  wokenBy: BrokerWake;
  ok: boolean;
  counts: Record<string, number>;
  again: boolean;
  idle: boolean;
  position: unknown | null;
  error: string | null;
}

/** One row of `lt_brokers`: what the holder last reported for a broker. */
export interface BrokerStatus {
  name: string;
  holder: string;
  state: BrokerState;
  roles: string[];
  /** The fleet the broker governs, when it is a fleet's governor. */
  governs: { siteId: string; fleetId: string } | null;
  last_pass_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  consecutive_failures: number;
  counts: Record<string, number>;
  /** Why the last pass ran. */
  last_woken_by: BrokerWake | null;
  /** The saved position, as stored. */
  position: unknown | null;
  position_at: string | null;
  updated_at: string;
}
