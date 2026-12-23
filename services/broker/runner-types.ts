import type { LTClient } from '../../sdk';
import type { BrokerPassResult } from '../../types/broker';

import type { BrokerSnapshot } from './status';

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
