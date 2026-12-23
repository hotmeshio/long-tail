import type { BrokerState, BrokerStatus } from '../../api/brokers';

export const BROKER_STATE_DOT: Record<BrokerState, string> = {
  running: 'bg-status-success-graphic',
  waiting: 'bg-text-quaternary',
  'backing-off': 'bg-status-warning',
};

export const BROKER_STATE_LABEL: Record<BrokerState, string> = {
  running: 'running a pass',
  waiting: 'waiting for work',
  'backing-off': 'backing off after a failed pass',
};

export function isBackingOff(broker: BrokerStatus): boolean {
  return broker.state === 'backing-off';
}

/** Counters from the last pass on one line: `matched 3 · skipped 1`. */
export function countsLine(counts: BrokerStatus['counts']): string {
  return Object.entries(counts)
    .map(([key, value]) => `${key} ${value}`)
    .join(' · ');
}

/** A saved position on one line: a string as it is, anything else as compact JSON; empty when none. */
export function positionLine(position: BrokerStatus['position']): string {
  if (position === null || position === undefined) return '';
  return typeof position === 'string' ? position : JSON.stringify(position);
}

/** Failed passes in a row, in words; empty when the last pass was good. */
export function failuresLine(broker: BrokerStatus): string {
  const n = broker.consecutive_failures;
  return n > 0 ? `${n} failed pass${n === 1 ? '' : 'es'}` : '';
}

/** The containers that hold the lock; one in a settled deployment. */
export function holdersOf(brokers: BrokerStatus[]): string[] {
  return [...new Set(brokers.map((b) => b.holder))].sort();
}
