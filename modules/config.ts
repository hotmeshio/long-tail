/** A positive integer from the environment, or the default when unset or malformed. */
function positiveInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export const config = {
  POSTGRES_HOST: process.env.POSTGRES_HOST || 'localhost',
  POSTGRES_PORT: parseInt(process.env.POSTGRES_PORT || '5415', 10),
  POSTGRES_USER: process.env.POSTGRES_USER || 'postgres',
  POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD || 'password',
  // In test environments, always use the test database to prevent accidental
  // pollution of the dev/prod database from test runs.
  POSTGRES_DB: process.env.NODE_ENV === 'test'
    ? 'longtail_test'
    : (process.env.POSTGRES_DB || 'longtail'),

  EVENT_TRANSPORT: process.env.EVENT_TRANSPORT || '',
  NATS_URL: process.env.NATS_URL || 'nats://localhost:4222',
  NATS_WS_URL: process.env.NATS_WS_URL || '',
  NATS_TOKEN: process.env.NATS_TOKEN || '',
  /** A subscribe-only NATS credential for browsers that connect without the proxy. */
  NATS_DASHBOARD_TOKEN: process.env.NATS_DASHBOARD_TOKEN || '',
  /** How long a browser's WebSocket proxy ticket admits an upgrade. The dashboard fetches one per attempt. */
  NATS_WS_TICKET_TTL_SECONDS: positiveInt('NATS_WS_TICKET_TTL_SECONDS', 300),
  /** Largest WebSocket frame the proxy accepts from a browser, near NATS's own max_payload. */
  NATS_WS_MAX_PAYLOAD_BYTES: positiveInt('NATS_WS_MAX_PAYLOAD_BYTES', 1024 * 1024),
  /** How often the proxy rechecks a connection holder's account; a change closes the connection. */
  NATS_WS_RECHECK_SECONDS: positiveInt('NATS_WS_RECHECK_SECONDS', 60),
  /**
   * Dashboard reconnect: first backoff delay, delay cap, how long a drop lasts
   * before the banner shows, and the window the first retry and catch-up
   * refetch spread across.
   */
  NATS_RECONNECT_INITIAL_MS: positiveInt('NATS_RECONNECT_INITIAL_MS', 1000),
  NATS_RECONNECT_MAX_MS: positiveInt('NATS_RECONNECT_MAX_MS', 60000),
  NATS_LIVE_NOTICE_AFTER_MS: positiveInt('NATS_LIVE_NOTICE_AFTER_MS', 30000),
  NATS_RECONNECT_SPREAD_MS: positiveInt('NATS_RECONNECT_SPREAD_MS', 5000),
  /**
   * Dashboard refresh on events. A burst coalesces for COALESCE_MS, then a lane
   * flushes at most once per MIN_INTERVAL_MS. `false` makes events mark views
   * stale without fetching. Focus refetch is off unless turned on.
   */
  REALTIME_REFRESH_ENABLED: process.env.REALTIME_REFRESH_ENABLED !== 'false',
  REALTIME_REFETCH_ON_FOCUS: process.env.REALTIME_REFETCH_ON_FOCUS === 'true',
  REALTIME_REFRESH_DETAIL_COALESCE_MS: positiveInt('REALTIME_REFRESH_DETAIL_COALESCE_MS', 300),
  REALTIME_REFRESH_DETAIL_MIN_INTERVAL_MS: positiveInt('REALTIME_REFRESH_DETAIL_MIN_INTERVAL_MS', 2000),
  REALTIME_REFRESH_LIST_COALESCE_MS: positiveInt('REALTIME_REFRESH_LIST_COALESCE_MS', 500),
  REALTIME_REFRESH_LIST_MIN_INTERVAL_MS: positiveInt('REALTIME_REFRESH_LIST_MIN_INTERVAL_MS', 10000),
  REALTIME_REFRESH_SUMMARY_COALESCE_MS: positiveInt('REALTIME_REFRESH_SUMMARY_COALESCE_MS', 1000),
  REALTIME_REFRESH_SUMMARY_MIN_INTERVAL_MS: positiveInt('REALTIME_REFRESH_SUMMARY_MIN_INTERVAL_MS', 10000),

  PORT: parseInt(process.env.PORT || '3000', 10),
  NODE_ENV: process.env.NODE_ENV || 'development',

  JWT_SECRET: process.env.JWT_SECRET || '',

  // Mint the seeded mcp-service account's API keys and print them to stdout once, at first seed.
  // Local docker compose sets it; elsewhere a superadmin mints keys from the dashboard.
  LT_SEED_SERVICE_KEYS: process.env.LT_SEED_SERVICE_KEYS === 'true',

  // Enables the OAuth authorization server for /mcp when start() passes no auth.oauthServer.
  LT_OAUTH_ISSUER: process.env.LT_OAUTH_ISSUER || '',
  /** Spent, expired and revoked OAuth rows are deleted once older than this many days. */
  OAUTH_RETENTION_DAYS: positiveInt('OAUTH_RETENTION_DAYS', 7),
  /** Least time between one process's OAuth sweeps. A sweep runs on an OAuth write. */
  OAUTH_SWEEP_SECONDS: positiveInt('OAUTH_SWEEP_SECONDS', 600),

  HONEYCOMB_API_KEY: process.env.HONEYCOMB_API_KEY || '',

  // Resolver schema enforcement: TTL for the cached enforcing-role set and
  // latest role form schemas. Bounds cross-container staleness after a role
  // admin flips enforce_schema or edits a schema; pinned snapshots are
  // immutable and cache indefinitely.
  ROLE_ENFORCEMENT_CACHE_TTL_MS: parseInt(process.env.ROLE_ENFORCEMENT_CACHE_TTL_MS || '30000', 10),

  // Escalation analytics (aggregateByFacets / timelineByFacet) bounds.
  // MAX_GROUPS caps the result-group page (the API signals `overflow` instead
  // of silently truncating); MAX_WINDOW_DAYS caps a dwell/timeline window so
  // one query can never sweep unbounded history. The two cache TTLs split by
  // anchor: now-anchored results tolerate pace-board-grade staleness, while a
  // fully-past window is immutable under every long-tail write path and may
  // live longer; MAX_ENTRIES LRU-bounds the past cache.
  LT_ANALYTICS_MAX_GROUPS: parseInt(process.env.LT_ANALYTICS_MAX_GROUPS || '5000', 10),
  LT_ANALYTICS_MAX_WINDOW_DAYS: parseInt(process.env.LT_ANALYTICS_MAX_WINDOW_DAYS || '35', 10),
  LT_ANALYTICS_MAX_RESOLVED_WINDOW_DAYS: parseInt(process.env.LT_ANALYTICS_MAX_RESOLVED_WINDOW_DAYS || '366', 10),
  LT_ANALYTICS_CACHE_TTL_MS: parseInt(process.env.LT_ANALYTICS_CACHE_TTL_MS || '30000', 10),
  LT_ANALYTICS_PAST_CACHE_TTL_MS: parseInt(process.env.LT_ANALYTICS_PAST_CACHE_TTL_MS || '600000', 10),
  LT_ANALYTICS_CACHE_MAX_ENTRIES: parseInt(process.env.LT_ANALYTICS_CACHE_MAX_ENTRIES || '512', 10),

  /**
   * Escalation file links: the default signed-link lifetime, and its bounds.
   * A ref's expiresIn and the reader's live claim stretch the link within
   * these bounds; nothing signs past the max.
   */
  LT_ESCALATION_FILE_URL_TTL_SECONDS: positiveInt('LT_ESCALATION_FILE_URL_TTL_SECONDS', 900),
  LT_ESCALATION_FILE_URL_MIN_SECONDS: positiveInt('LT_ESCALATION_FILE_URL_MIN_SECONDS', 60),
  LT_ESCALATION_FILE_URL_MAX_SECONDS: positiveInt('LT_ESCALATION_FILE_URL_MAX_SECONDS', 14400),
  /** Whether /mcp exposes read_escalation_file. Off unless set to true. */
  LT_MCP_ESCALATION_FILE_READ: process.env.LT_MCP_ESCALATION_FILE_READ === 'true',
  /** Largest file read_escalation_file returns, in bytes. */
  LT_MCP_ESCALATION_FILE_READ_MAX_BYTES: positiveInt('LT_MCP_ESCALATION_FILE_READ_MAX_BYTES', 10_485_760),

  /** Identity keys (badge tokens) leave user reads and need credentialIssuer to write. `false` keeps the earlier behavior. */
  LT_PROTECT_IDENTITY_KEYS: process.env.LT_PROTECT_IDENTITY_KEYS !== 'false',
  /** Label sheets: the media a job prints on when neither the job nor the template names one. */
  LT_LABELS_DEFAULT_MEDIA: process.env.LT_LABELS_DEFAULT_MEDIA || 'a4-l7160',
  /** Most labels one print job may hold. */
  LT_LABELS_MAX_PER_JOB: positiveInt('LT_LABELS_MAX_PER_JOB', 1000),
  /** Most identity credentials (badges) one print job may hold. */
  LT_LABELS_MAX_CREDENTIALS_PER_JOB: positiveInt('LT_LABELS_MAX_CREDENTIALS_PER_JOB', 200),
  /** How long one process holds a print job's delivery before a retry may send it. */
  LT_LABELS_DELIVERY_LEASE_SECONDS: positiveInt('LT_LABELS_DELIVERY_LEASE_SECONDS', 120),
  /** How /api/files serves HTML, SVG, XML and script: sandbox, attachment or inline. */
  LT_FILE_ACTIVE_CONTENT: process.env.LT_FILE_ACTIVE_CONTENT || 'sandbox',
  /** Bot keys with scopes but no api:write on /api: off, report-only or enforce. */
  LT_KEY_SCOPE_ENFORCEMENT: process.env.LT_KEY_SCOPE_ENFORCEMENT || 'off',
  /** Role locked facets: enforce refuses a patch that changes one, report-only logs it and lets it through. */
  LT_LOCKED_FACETS: process.env.LT_LOCKED_FACETS || 'enforce',
  /** Security headers on every Long Tail response: off, enforce or report-only. */
  LT_SECURITY_HEADERS: process.env.LT_SECURITY_HEADERS || 'off',
  /** Sources added to the CSP baseline, as `directive source ...; directive source ...`. */
  LT_CSP_DIRECTIVES: process.env.LT_CSP_DIRECTIVES || '',
  /** Where browsers send CSP violation reports. */
  LT_CSP_REPORT_URI: process.env.LT_CSP_REPORT_URI || '',
  /** Strict-Transport-Security value, e.g. `max-age=31536000; includeSubDomains`. */
  LT_HSTS: process.env.LT_HSTS || '',
  /** Origins allowed to open the Socket.IO connection, comma separated. Default: any. */
  LT_SOCKET_CORS_ORIGINS: process.env.LT_SOCKET_CORS_ORIGINS || '',
  /** Whether the dashboard keeps sign-in credentials for silent renewal: stored or off. */
  LT_DASHBOARD_CREDENTIAL_REFRESH: process.env.LT_DASHBOARD_CREDENTIAL_REFRESH || 'stored',
};

export const postgres_options: Record<string, unknown> = {
  host: config.POSTGRES_HOST,
  port: config.POSTGRES_PORT,
  user: config.POSTGRES_USER,
  password: config.POSTGRES_PASSWORD,
  database: config.POSTGRES_DB,
};
