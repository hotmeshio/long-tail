/** Class of the two-key session advisory lock the broker holder takes; apart from retention and cron. */
export const BROKER_LOCK_CLASS = 41_870;
export const BROKER_LOCK_OBJECT = 0;

export const BROKER_LOG = {
  LEADER_ACQUIRED: '[lt-broker] leader.acquired',
  LEADER_RELEASED: '[lt-broker] leader.released',
  PASS_OK: '[lt-broker] pass.ok',
  PASS_FAILED: '[lt-broker] pass.failed',
  PASS_TIMED_OUT: '[lt-broker] pass.timed_out',
  PASS_STUCK: '[lt-broker] pass.stuck',
  STATUS_WRITE_FAILED: '[lt-broker] status.write_failed',
  SIGNAL_SEND_FAILED: '[lt-broker] signal.send_failed',
  POSITION_RESET: '[lt-broker] position.reset',
  DEPOSED: '[lt-broker] deposed',
  TERM_CLAIM_FAILED: '[lt-broker] term.claim_failed',
} as const;

export const BROKER_STATE = {
  RUNNING: 'running',
  WAITING: 'waiting',
  BACKING_OFF: 'backing-off',
} as const;

export const BROKER_WAKE = {
  START: 'start',
  EVENT: 'event',
  INTERVAL: 'interval',
  AGAIN: 'again',
  RETRY: 'retry',
  WAKE: 'wake',
} as const;

/** Postgres channel the holder listens on, on its lock connection. Payload: `<kind>:<broker name>`. */
export const BROKER_SIGNAL_CHANNEL = 'lt_broker_signal';

export const BROKER_SIGNAL = {
  WAKE: 'wake',
  RESET: 'reset',
} as const;

export type BrokerSignalKind = (typeof BROKER_SIGNAL)[keyof typeof BROKER_SIGNAL];

/** Each container sends at most one wake per broker per gap, first and last of a burst. */
export const BROKER_SIGNAL_SEND_GAP_MS = 250;

/** Largest position, as JSON. A position is a cursor or an offset, not a store. */
export const BROKER_POSITION_MAX_BYTES = 8 * 1024;

export const BROKER_EVENT_SOURCE = 'broker';

/** Subject of the event each status write publishes. */
export function brokerUpdatedSubject(token: string): string {
  return `system.broker.${token}.updated`;
}

/** Default external id of a broker's bot. */
export function brokerBotName(name: string): string {
  return `broker-${name}`;
}
