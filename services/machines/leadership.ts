/**
 * One gateway per line across every replica. Each line contends for a
 * Postgres advisory lock on a dedicated connection; `pg_advisory_lock`
 * waits on the server, so standby replicas hold no timers and the next one
 * takes over the moment the leader's session ends.
 */

import { SessionLock, type SessionLockOptions } from '../../lib/leadership/session-lock';

const LOCK_SQL = 'SELECT pg_advisory_lock(hashtext($1))';
const UNLOCK_SQL = 'SELECT pg_advisory_unlock(hashtext($1))';

export type LeadershipOptions = SessionLockOptions;

export class LineLeadership extends SessionLock {
  constructor(readonly key: string, opts: LeadershipOptions = {}) {
    super({ lock: LOCK_SQL, unlock: UNLOCK_SQL, values: [key] }, opts);
  }
}
