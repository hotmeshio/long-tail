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
} as const;

export const BROKER_EVENT_SOURCE = 'broker';

/** Subject of the event each status write publishes. */
export function brokerUpdatedSubject(token: string): string {
  return `system.broker.${token}.updated`;
}

/** Default external id of a broker's bot. */
export function brokerBotName(name: string): string {
  return `broker-${name}`;
}
