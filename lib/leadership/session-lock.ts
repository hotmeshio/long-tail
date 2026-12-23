/**
 * One holder across every replica. Each contender waits for a Postgres
 * session advisory lock on a dedicated connection; `pg_advisory_lock` waits
 * on the server, so standby replicas hold no timers and the next one takes
 * over the moment the holder's session ends.
 *
 * The holder pings its connection while it leads. A holder that loses the
 * database (its network, or the primary) stands down within a few seconds,
 * before the server ends its session for missed keepalives (about 11 s, see
 * SESSION_OPTIONS) and lets the next replica lead. So two never lead at once,
 * even when the old holder can still reach everything but Postgres.
 */

import type { Notification, PoolClient } from 'pg';

import { getPool } from '../db';

const RETRY_MS = 5_000;
const PING_MS = 3_000;
/** A ping slower than this reads as a lost database. With PING_MS it stays well inside the server's dead-peer window. */
const PING_TIMEOUT_MS = 3_000;
const PING_SQL = 'SELECT 1';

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
  /** How often the holder pings its connection, and how long it waits for the answer. */
  pingMs?: number;
  pingTimeoutMs?: number;
  /** LISTEN on the lock's connection while leading, so notifications reach only the holder. */
  listen?: SessionLockListen;
}

export interface SessionLockListen {
  /** A Postgres channel name: lowercase letters, digits and underscores. */
  channel: string;
  onNotify: (payload: string) => void;
}

const CHANNEL_NAME = /^[a-z_][a-z0-9_]*$/;

export class SessionLock {
  private client?: PoolClient;
  private stopped = false;
  private leading = false;
  private endTurn?: (err?: Error) => void;
  private endPause?: () => void;
  private readonly connect: () => Promise<PoolClient>;
  private readonly retryMs: number;
  private readonly pingMs: number;
  private readonly pingTimeoutMs: number;
  private readonly listen?: SessionLockListen;
  private onNotification?: (msg: Notification) => void;

  constructor(private readonly statement: SessionLockStatement, opts: SessionLockOptions = {}) {
    this.connect = opts.connect ?? (() => getPool().connect());
    this.retryMs = opts.retryMs ?? RETRY_MS;
    this.pingMs = opts.pingMs ?? PING_MS;
    this.pingTimeoutMs = opts.pingTimeoutMs ?? PING_TIMEOUT_MS;
    if (opts.listen && !CHANNEL_NAME.test(opts.listen.channel)) {
      throw new Error(`listen channel "${opts.listen.channel}" must be lowercase letters, digits and underscores`);
    }
    this.listen = opts.listen;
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
    this.onNotification = undefined;
    // stop() has let the connection go.
    if (this.stopped) return;
    await lost(err);
    this.client = undefined;
    client.release(true);
  }

  /** Lead while the lock is held; the error that ended it. */
  private async holdLock(client: PoolClient, lead: () => Promise<void>): Promise<Error> {
    let endThisTurn!: (err?: Error) => void;
    const ended = new Promise<Error>((resolve) => {
      client.once('error', resolve);
      endThisTurn = (err?: Error) => resolve(err ?? new Error('leadership stopped'));
    });
    this.endTurn = endThisTurn;
    let stopPinging: () => void = () => undefined;
    try {
      await client.query(this.statement.lock, this.statement.values);
      if (this.stopped) return new Error('leadership stopped');
      this.leading = true;
      stopPinging = this.ping(client, endThisTurn);
      await this.startListening(client);
      await lead();
      return await ended;
    } catch (err) {
      return err as Error;
    } finally {
      stopPinging();
    }
  }

  private async startListening(client: PoolClient): Promise<void> {
    if (!this.listen) return;
    const { channel, onNotify } = this.listen;
    this.onNotification = (msg) => {
      if (msg.channel === channel) onNotify(msg.payload ?? '');
    };
    client.on('notification', this.onNotification);
    await client.query(`LISTEN ${channel}`);
  }

  /** A connection going back to the pool carries no subscription and no handler. */
  private async stopListening(client: PoolClient): Promise<void> {
    if (!this.onNotification) return;
    client.off('notification', this.onNotification);
    this.onNotification = undefined;
    if (this.listen) await client.query(`UNLISTEN ${this.listen.channel}`);
  }

  /**
   * Ping the lock's connection until the turn ends; a failed or late answer ends it. The caller
   * then destroys the connection, which cancels a ping still waiting.
   */
  private ping(client: PoolClient, endThisTurn: (err: Error) => void): () => void {
    let waiting = false;
    const timer = setInterval(() => {
      if (waiting) return;
      waiting = true;
      const late = setTimeout(() => endThisTurn(new Error(`the lock's connection did not answer within ${this.pingTimeoutMs}ms`)), this.pingTimeoutMs);
      client.query(PING_SQL).then(() => undefined, (err: Error) => endThisTurn(err)).finally(() => {
        clearTimeout(late);
        waiting = false;
      });
    }, this.pingMs);
    return () => clearInterval(timer);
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
      await this.stopListening(client);
      await client.query(this.statement.unlock, this.statement.values);
      client.release();
    } catch {
      client.release(true);
    }
  }
}
