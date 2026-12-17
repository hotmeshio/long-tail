import { Client, Pool, type ClientConfig } from 'pg';

import { postgres_options } from '../../modules/config';
import { loggerRegistry } from '../logger';

/** A new connection that cannot be established within this window fails instead of hanging. */
const CONNECT_TIMEOUT_MS = 10_000;
/** Idle time before this side probes the server, so a connection to a lost primary fails in seconds. */
const KEEPALIVE_DELAY_MS = 10_000;

/**
 * Every session's startup settings. Long-tail's shared tables live in public: Postgres's
 * default search_path is `"$user", public`, and a schema named after the connecting role
 * (a HotMesh app schema named after the DB user) would silently take every unqualified
 * statement, migrations included. The keepalives are the server's side: it probes a silent
 * peer after 5 s, every 2 s, and ends its session after 3 misses. A node that loses power
 * or its network sends nothing, so without them its sessions, and the advisory locks they
 * hold (leadership, migrations), outlive it by the OS default of two hours.
 */
export const SESSION_OPTIONS = '-c search_path=public -c tcp_keepalives_idle=5 -c tcp_keepalives_interval=2 -c tcp_keepalives_count=3';

let pool: Pool | null = null;

/** A lost socket fails the pending query; its 'error' event must never end the process. */
function onConnectionError(error: Error): void {
  loggerRegistry.debug(`[lt-db] connection error: ${error.message}`);
}

function onIdleConnectionLost(error: Error): void {
  loggerRegistry.warn(`[lt-db] pooled connection lost: ${error.message}`);
}

/** `pg.Client` that carries an 'error' listener from construction. */
class GuardedClient extends Client {
  constructor(config?: string | ClientConfig) {
    super(config);
    this.on('error', onConnectionError);
  }
}

export function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
      keepAlive: true,
      keepAliveInitialDelayMillis: KEEPALIVE_DELAY_MS,
      ...postgres_options,
      // HotMesh connections (getConnection) keep their own: the engine fully qualifies its app schemas.
      options: SESSION_OPTIONS,
    });
    pool.on('error', onIdleConnectionLost);
    // pg-pool drops its own listener while a client is checked out
    pool.on('connect', (client) => client.on('error', onConnectionError));
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

/**
 * A connected client outside the pool, for sessions that hold state across
 * statements (advisory locks, LISTEN). The caller ends it.
 */
export async function connectDedicatedClient(): Promise<Client> {
  const client = new GuardedClient({
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    keepAlive: true,
    keepAliveInitialDelayMillis: KEEPALIVE_DELAY_MS,
    ...(postgres_options as ClientConfig),
    options: SESSION_OPTIONS,
  });
  await client.connect();
  return client;
}

/**
 * HotMesh connection descriptor: `{ class: GuardedClient, options: postgres_options }`.
 * Use this everywhere HotMesh / Durable APIs need a connection config
 * instead of importing `pg` and `postgres_options` directly.
 */
export function getConnection() {
  return { class: GuardedClient, options: postgres_options };
}
