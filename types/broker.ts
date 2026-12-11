import type { LTClient } from '../sdk';
import type { LTLoggerAdapter } from './logger';

/** Why a pass ran. */
export type BrokerWake = 'start' | 'event' | 'interval' | 'again' | 'retry';

export type BrokerState = 'running' | 'waiting' | 'backing-off';

export interface LTBrokerConfig {
  /** Unique. Names the bot, the status row and the log lines. */
  name: string;
  /** One pass. Stateless: read escalations, write escalations, return. */
  run: (ctx: BrokerContext) => Promise<BrokerPass | void>;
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
  /** External id of the bot the broker acts as. Default `broker-<name>`, created at startup. */
  executeAs?: string;
  /** The fleet the broker governs. Set for a fleet's `governors`; shown with the broker. */
  governs?: { siteId: string; fleetId: string };
}

export interface BrokerContext {
  name: string;
  /** Client bound to the broker's bot. */
  lt: LTClient;
  /** Aborted at timeout and at shutdown. */
  signal: AbortSignal;
  logger: LTLoggerAdapter;
  wokenBy: BrokerWake;
}

export interface BrokerPass {
  /** True asks for another pass after `minGap`: there was more to do than one pass took. */
  again?: boolean;
  /** Free-form counters for the status view, e.g. { matched: 3 }. */
  counts?: Record<string, number>;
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
  updated_at: string;
}
