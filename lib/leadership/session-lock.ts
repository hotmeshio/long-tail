/**
 * One holder across every replica. Each contender waits for a Postgres
 * session advisory lock on a dedicated connection; `pg_advisory_lock` waits
 * on the server, so standby replicas hold no timers and the next one takes
 * over the moment the holder's session ends.
 */

import type { PoolClient } from 'pg';

import { getPool } from '../db';

const RETRY_MS = 5_000;

export interface SessionLockStatement {
  /** The statement that waits for the lock, e.g. `SELECT pg_advisory_lock($1, $2)`. */
  lock: string;
  /** The statement that gives the same lock back. */
  unlock: string;
  values: unknown[];
}

export interface SessionLockOptions {
  /** A dedicated connection for the lock; the shared pool's by default. */
  connect?: () => Promise<PoolClient>;
  /** The pause before contending again. */
  retryMs?: number;
}

export class SessionLock {
  private client?: PoolClient;
  private stopped = false;
  private leading = false;
  private endTurn?: (err?: Error) => void;
  private endPause?: () => void;
  private readonly connect: () => Promise<PoolClient>;
  private readonly retryMs: number;

  constructor(private readonly statement: SessionLockStatement, opts: SessionLockOptions = {}) {
    this.connect = opts.connect ?? (() => getPool().connect());
    this.retryMs = opts.retryMs ?? RETRY_MS;
  }

  /**
   * Wait for the lock, then call `lead`. When the connection is refused,
   * leading fails or the connection drops, `lost` runs before this replica lets
   * the lock go, so no other replica leads alongside a holder that is
   * stopping; then it contends again after a pause.
   */
  async run(lead: () => Promise<void>, lost: (err: Error) => Promise<void>): Promise<void> {
    while (!this.stopped) {
      await this.leadOnce(lead, lost);
      if (this.stopped) return;
      await this.pause();
    }
  }

  private pause(): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.retryMs);
      this.endPause = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  private async leadOnce(lead: () => Promise<void>, lost: (err: Error) => Promise<void>): Promise<void> {
    let client: PoolClient;
    try {
      client = await this.connect();
    } catch (err) {
      if (!this.stopped) await lost(err as Error);
      return;
    }
    if (this.stopped) {
      client.release(true);
      return;
    }
    this.client = client;
    const err = await this.holdLock(client, lead);
    this.leading = false;
    this.endTurn = undefined;
    // stop() has let the connection go.
    if (this.stopped) return;
    await lost(err);
    this.client = undefined;
    client.release(true);
  }

  /** Lead while the lock is held; the error that ended it. */
  private async holdLock(client: PoolClient, lead: () => Promise<void>): Promise<Error> {
    const ended = new Promise<Error>((resolve) => {
      client.once('error', resolve);
      this.endTurn = (err?: Error) => resolve(err ?? new Error('leadership stopped'));
    });
    try {
      await client.query(this.statement.lock, this.statement.values);
      if (this.stopped) return new Error('leadership stopped');
      this.leading = true;
      await lead();
      return await ended;
    } catch (err) {
      return err as Error;
    }
  }

  /** The holder gives its turn up without stopping: `lost` runs, the lock goes, and it contends again after the pause. */
  relinquish(reason: string): void {
    if (!this.leading) return;
    this.endTurn?.(new Error(reason));
  }

  /** A holder unlocks; a replica still waiting drops its connection, which ends the wait. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.endTurn?.();
    this.endPause?.();
    const client = this.client;
    this.client = undefined;
    if (!client) return;
    if (!this.leading) {
      client.release(true);
      return;
    }
    try {
      await client.query(this.statement.unlock, this.statement.values);
      client.release();
    } catch {
      client.release(true);
    }
  }
}
