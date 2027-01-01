/**
 * Platform defaults — single source of truth for tunable constants.
 *
 * Every value can be overridden via the corresponding environment variable.
 * When adding a new constant, follow the pattern:
 *   env → parse → fallback to sensible default.
 *
 * Grouped by domain so related knobs live together.
 */

function envInt(key: string, fallback: number): number {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? fallback : n;
}

function envStr(key: string, fallback: string): string {
  return process.env[key] || fallback;
}

// ── LLM ──────────────────────────────────────────────────────────────

/** Primary model for agentic/insight workflows (tool-calling capable). */
export const LLM_MODEL_PRIMARY = envStr('LT_LLM_MODEL_PRIMARY', 'claude-sonnet-4-6');

/** Lighter model for summarization, interpretation, and vision tasks. */
export const LLM_MODEL_SECONDARY = envStr('LT_LLM_MODEL_SECONDARY', 'claude-haiku-4-5-20251001');

/** Base URL for OpenAI-compatible providers (Groq, Together, local). */
export const LLM_BASE_URL = process.env.LT_LLM_BASE_URL || undefined;

/** Default max_tokens when the LLM is called without tool definitions. */
export const LLM_MAX_TOKENS_DEFAULT = envInt('LT_LLM_MAX_TOKENS_DEFAULT', 1500);

/** Max tokens for structured JSON interpretation steps. */
export const LLM_MAX_TOKENS_JSON = envInt('LT_LLM_MAX_TOKENS_JSON', 800);

/** Max tokens for vision/document extraction calls. */
export const LLM_MAX_TOKENS_VISION = envInt('LT_LLM_MAX_TOKENS_VISION', 2000);

/** Truncate arrays beyond this length before sending to the LLM. */
export const LLM_MAX_ARRAY_ITEMS = envInt('LT_LLM_MAX_ARRAY_ITEMS', 25);

/** Hard character cap on serialized input payloads sent to the LLM. */
export const LLM_MAX_INPUT_CHARS = envInt('LT_LLM_MAX_INPUT_CHARS', 12_000);

/** Max characters for a single tool result before truncation in the agentic loop. */
export const TOOL_RESULT_MAX_CHARS = envInt('LT_TOOL_RESULT_MAX_CHARS', 50_000);

// ── Tool execution ───────────────────────────────────────────────────

/** Max agentic loop iterations for MCP triage workflows. */
export const TOOL_ROUNDS_TRIAGE = envInt('LT_TOOL_ROUNDS_TRIAGE', 10);

/** Max agentic loop iterations for mcpQuery (higher — includes recall + discover + persist phases). */
export const TOOL_ROUNDS_MCP_QUERY = envInt('LT_TOOL_ROUNDS_MCP_QUERY', 15);

/** Cap on `limit` argument baked into generated YAML tool steps. */
export const TOOL_ARG_LIMIT_CAP = envInt('LT_TOOL_ARG_LIMIT_CAP', 25);

// ── Workflow execution ───────────────────────────────────────────────

/** Default graph expiry in seconds for generated YAML workflows (5 min — must exceed longest activity chain). */
export const WORKFLOW_EXPIRE_SECS = envInt('LT_WORKFLOW_EXPIRE_SECS', 300);

/** Default job expiry in seconds for workflow executions (30 days). */
export const JOB_EXPIRE_SECS = envInt('LT_JOB_EXPIRE_SECS', 30 * 24 * 60 * 60);

/** Default timeout (ms) for synchronous workflow invocations (5 min — matches WORKFLOW_EXPIRE_SECS). */
export const WORKFLOW_SYNC_TIMEOUT_MS = envInt('LT_WORKFLOW_SYNC_TIMEOUT_MS', 300_000);

/** MCP tool call timeout (ms). Overrides the MCP SDK default of 60s which is too short for browser automation. */
export const MCP_TOOL_TIMEOUT_MS = envInt('LT_MCP_TOOL_TIMEOUT_MS', 300_000);

/** Config cache TTL in milliseconds. */
export const CONFIG_CACHE_TTL_MS = envInt('LT_CONFIG_CACHE_TTL_MS', 5 * 60 * 1000);

// ── Query / pagination ───────────────────────────────────────────────

/** Default page size for MCP DB tool queries (find_tasks, etc.). */
export const QUERY_LIMIT_DEFAULT = envInt('LT_QUERY_LIMIT_DEFAULT', 25);

/** Maximum allowed page size for MCP DB tool queries. */
export const QUERY_LIMIT_MAX = envInt('LT_QUERY_LIMIT_MAX', 100);

/** Default page size for YAML workflow listings. */
export const YAML_LIST_LIMIT = envInt('LT_YAML_LIST_LIMIT', 50);

/** Default page size for YAML workflow version history. */
export const YAML_VERSION_LIMIT = envInt('LT_YAML_VERSION_LIMIT', 20);

// ── Escalation ──────────────────────────────────────────────────────

/** Maximum items per atomic bulk resolve (POST /escalations/resolve-all-or-none). */
export const ESCALATION_BULK_RESOLVE_MAX = envInt('LT_ESCALATION_BULK_RESOLVE_MAX', 100);

/** Largest reading a release may attach, in bytes of JSON. */
export const RELEASE_READING_MAX_BYTES = envInt('LT_RELEASE_READING_MAX_BYTES', 16_384);

/**
 * Claim duration presets shown in the dashboard (minutes).
 * Override via JSON array, e.g. LT_CLAIM_DURATION_OPTIONS='[15,30,60,480]'
 */
export const CLAIM_DURATION_OPTIONS: number[] = (() => {
  const raw = process.env.LT_CLAIM_DURATION_OPTIONS;
  if (!raw) return [15, 30, 60, 240];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((n: any) => typeof n === 'number' && n > 0)) {
      return parsed;
    }
  } catch { /* fall through */ }
  return [15, 30, 60, 240];
})();

// ── Text processing ─────────────────────────────────────────────────

/** Common stop words filtered from keyword extraction (tag derivation, FTS queries, prompt parsing). */
export const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was',
  'not', 'but', 'has', 'have', 'had', 'been', 'will', 'can', 'all',
  'please', 'take', 'make', 'show', 'get', 'use', 'find', 'give',
  'want', 'need', 'would', 'could', 'should', 'about', 'what', 'how',
]);

// ── Formatting ───────────────────────────────────────────────────────

/** YAML dump line width. */
export const YAML_LINE_WIDTH = envInt('LT_YAML_LINE_WIDTH', 120);

// ── API keys and service tokens ──────────────────────────────────────

/** A key's `last_used_at` is stamped at most once per this many seconds. */
export const KEY_LAST_USED_STAMP_SECONDS = envInt('LT_KEY_LAST_USED_STAMP_SECONDS', 60);

/** How long a process remembers that a presented secret matched no digest-less row. */
export const KEY_DIGEST_MISS_MEMO_SECONDS = envInt('LT_KEY_DIGEST_MISS_MEMO_SECONDS', 300);

/** The most unmatched secrets a process remembers at once. */
export const KEY_DIGEST_MISS_MEMO_MAX = envInt('LT_KEY_DIGEST_MISS_MEMO_MAX', 1000);

// ── OAuth authorization server ───────────────────────────────────────

/** Access-token lifetime. Bounds how stale a token's roles can be when no revocation event arrives. */
export const OAUTH_ACCESS_TOKEN_TTL_SECONDS = envInt('LT_OAUTH_ACCESS_TOKEN_TTL_SECONDS', 300);

/** Refresh-token lifetime. Each refresh issues a new one. */
export const OAUTH_REFRESH_TOKEN_TTL_SECONDS = envInt('LT_OAUTH_REFRESH_TOKEN_TTL_SECONDS', 30 * 24 * 60 * 60);

/** Authorization-code lifetime, from consent to the client's token request. */
export const OAUTH_CODE_TTL_SECONDS = envInt('LT_OAUTH_CODE_TTL_SECONDS', 60);

/** Client registrations allowed per address in each window. */
export const OAUTH_REGISTRATIONS_PER_WINDOW = envInt('LT_OAUTH_REGISTRATIONS_PER_WINDOW', 20);

/** Registration rate-limit window. */
export const OAUTH_REGISTRATION_WINDOW_SECONDS = envInt('LT_OAUTH_REGISTRATION_WINDOW_SECONDS', 600);

/** The outcome of a verb refused on the caller's own lapsed claim; a client claims again and repeats it. */
export const CLAIM_EXPIRED_OUTCOME = 'claim-expired';

// ── Brokers ──────────────────────────────────────────────────────────

/** Longest wait between a broker's passes when nothing wakes it. */
export const BROKER_EVERY = envStr('LT_BROKER_EVERY', '30s');

/** First wait after a failed broker pass. */
export const BROKER_BACKOFF_MIN = envStr('LT_BROKER_BACKOFF_MIN', '1s');

/** Longest wait after a run of failed broker passes. */
export const BROKER_BACKOFF_MAX = envStr('LT_BROKER_BACKOFF_MAX', '1m');

/** Longest one broker pass may run. */
export const BROKER_TIMEOUT = envStr('LT_BROKER_TIMEOUT', '30s');

/** Shortest time between the starts of two passes of one broker. */
export const BROKER_MIN_GAP = envStr('LT_BROKER_MIN_GAP', '1s');

/** Shortest time between two status writes for one broker in a steady state. */
export const BROKER_STATUS_GAP_MS = envInt('LT_BROKER_STATUS_GAP_MS', 5_000);
