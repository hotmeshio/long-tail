import { Durable } from '@hotmeshio/hotmesh';

import { getPool, getConnection } from '../../lib/db';
import { loggerRegistry } from '../../lib/logger';

// ---------------------------------------------------------------------------
// Escalation client — long-tail's service layer talks to the shared
// `public.hmsh_escalations` table exclusively through `client.escalations.*`
// (HotMesh 0.22.3). The escalation client is created off a `Durable.Client`,
// which injects `getHotMeshClient` so the escalation engine pool is shared
// with the rest of the app and torn down by `Durable.shutdown()`.
// ---------------------------------------------------------------------------

let durableClient: InstanceType<typeof Durable.Client> | null = null;

/** The raw `client.escalations` surface over `public.hmsh_escalations`. */
function rawEscalations() {
  if (!durableClient) {
    durableClient = new Durable.Client({ connection: getConnection() });
  }
  return durableClient.escalations;
}

/**
 * The escalation client, with the `lt_escalations` compatibility view ensured
 * exactly once per process. Every service function awaits this so the view is
 * present before the first read/write in any context (app, route test, or the
 * service-only test that runs `migrate()` without starting workers).
 */
export async function escalations() {
  await ensureEscalationCompatView();
  return rawEscalations();
}

let viewReady: Promise<void> | null = null;

/**
 * Replace the legacy `lt_escalations` table with a view over
 * `public.hmsh_escalations`. Idempotent and memoized per process.
 *
 * - Migrates any legacy rows into `hmsh_escalations` (no-op on a fresh DB), then
 *   RENAMES the legacy table to `lt_escalations_legacy` (a recoverable backup —
 *   never dropped here) so the view can take the `lt_escalations` name.
 * - Read-path consumers (role, agent, mcp, overview) and frozen test cleanup
 *   (`DELETE FROM lt_escalations`) continue to work unchanged against the view.
 * - The one-time conversion is serialized across concurrent containers with a
 *   dedicated Postgres advisory lock, so a multi-container deploy is safe.
 *
 * Safe to call eagerly at startup and lazily on first escalation use.
 */
export function ensureEscalationCompatView(): Promise<void> {
  if (!viewReady) viewReady = installEscalationCompatView();
  return viewReady;
}

// Dedicated advisory-lock id for the compat-view conversion. Distinct from
// migrate()'s lock (8675309) because this step runs after HotMesh engine init,
// outside the migrate() sequence.
const COMPAT_VIEW_LOCK_ID = 8675310;

async function installEscalationCompatView(): Promise<void> {
  // Force HotMesh engine init so `public.hmsh_escalations` exists before the
  // view binds to it (kvtables are deployed on first engine use).
  await rawEscalations().get('00000000-0000-0000-0000-000000000000');

  // Serialize the conversion across concurrent containers on a dedicated
  // connection. Only one process performs the migrate+rename; the rest acquire
  // the lock afterward, see the view already in place, and no-op (the DO block
  // is guarded and CREATE OR REPLACE VIEW is idempotent).
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [COMPAT_VIEW_LOCK_ID]);

    // Atomic table→view swap. The legacy-row migration + RENAME and the
    // CREATE VIEW commit together, so `lt_escalations` is never momentarily
    // absent — a concurrent reader sees either the old table or the new view,
    // never nothing. Postgres DDL is transactional, so a crash mid-swap rolls
    // back cleanly and the next container retries from a consistent state.
    try {
      await client.query('BEGIN');
      await client.query(MIGRATE_AND_RENAME_LEGACY_TABLE);
      await client.query(CREATE_COMPAT_VIEW);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }

    // Superseded-index drops run AFTER the swap, in autocommit — instant
    // catalog operations, idempotent across retries and multi-container
    // restarts. hmsh 0.25.0's stats indexes (idx_hmsh_esc_stats_pending /
    // _created / _resolved, shipped by the SDK's own deploy) serve the backlog
    // and window aggregates these earlier app-layer indexes covered, so
    // keeping them would only amplify every insert/claim/resolve write.
    await client.query(DROP_OLD_RESOLVED_INDEX);
    await client.query(DROP_OLD_CLAIMED_INDEX);
    await client.query(DROP_SUPERSEDED_PENDING_INDEX);
    await client.query(DROP_UNCONSUMED_CLAIMED_COVER_INDEX);
    await ensureMachineFacetStamp(client);
    loggerRegistry.info('[escalation] lt_escalations compatibility view ensured');
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [COMPAT_VIEW_LOCK_ID]).catch(() => {});
    client.release();
  }

  // The indexes long-tail owns build OUTSIDE the advisory lock:
  // CREATE INDEX CONCURRENTLY waits on every transaction holding a snapshot,
  // and sibling containers parked inside `SELECT pg_advisory_lock(...)` hold
  // exactly that — building inside the critical section would stall the build
  // against its own waiters. Out here the build blocks nothing (writes proceed
  // during CONCURRENTLY) and nothing blocks it.
  await ensureAppIndex('idx_hmsh_esc_resolved_cover', ENSURE_RESOLVED_COVER_INDEX);
  await ensureAppIndex('idx_hmsh_esc_ended_at', ENSURE_ENDED_AT_INDEX);
}

// The machine-facet stamp (056_machine_facets.sql) on the table HotMesh owns.
// Checked before it is created, so a boot never takes the table's lock when the
// trigger is already there; created again if an SDK upgrade rebuilt the table.
const MACHINE_FACET_STAMP_STATE = `
SELECT
  to_regprocedure('public.lt_machine_facets_stamp()') IS NOT NULL AS has_function,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.hmsh_escalations'::regclass AND tgname = 'lt_machine_facets_stamp' AND NOT tgisinternal
  ) AS has_trigger`;

const CREATE_MACHINE_FACET_STAMP = `
CREATE TRIGGER lt_machine_facets_stamp
  BEFORE INSERT ON public.hmsh_escalations
  FOR EACH ROW WHEN (NEW.metadata ? 'machineId')
  EXECUTE FUNCTION public.lt_machine_facets_stamp()`;

export async function ensureMachineFacetStamp(client: { query: (sql: string) => Promise<{ rows: any[] }> }): Promise<void> {
  const { rows } = await client.query(MACHINE_FACET_STAMP_STATE);
  if (!rows[0].has_function || rows[0].has_trigger) return;
  await client.query(CREATE_MACHINE_FACET_STAMP);
  loggerRegistry.info('[escalation] machine facet stamp installed on hmsh_escalations');
}

/** Reports existence + validity so a crash-orphaned INVALID build is rebuilt. */
const APP_INDEX_STATE = `
SELECT i.indisvalid AS valid
FROM pg_class c
JOIN pg_index i ON i.indexrelid = c.oid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relname = $1 AND n.nspname = 'public'`;

/**
 * Idempotent, concurrent-boot-safe build of one app-layer index.
 *
 * A crashed CONCURRENTLY build leaves an INVALID index behind, and
 * `CREATE INDEX CONCURRENTLY IF NOT EXISTS` would then skip it forever — so
 * validity is checked first and an invalid leftover is dropped and rebuilt.
 * A create that loses a cross-container race logs and defers to the next
 * boot, which observes the winner's valid index and no-ops.
 */
async function ensureAppIndex(name: string, ddl: string): Promise<void> {
  const pool = getPool();
  try {
    const { rows } = await pool.query(APP_INDEX_STATE, [name]);
    if (rows[0]?.valid === true) return;
    if (rows.length > 0) {
      await pool.query(`DROP INDEX IF EXISTS ${name}`);
    }
    await pool.query(ddl);
    loggerRegistry.info(`[escalation] ${name} ensured`);
  } catch (err: any) {
    loggerRegistry.warn(
      `[escalation] ${name} index build deferred to next boot: ${err.message}`,
    );
  }
}

// Migrate legacy `lt_escalations` rows into `hmsh_escalations` (idempotent),
// then preserve the original table as `lt_escalations_legacy` rather than
// dropping it — the rows survive untouched for verification and rollback; a
// later explicit migration can drop the backup once the cut is confirmed. Runs
// only while `lt_escalations` is still a real table; once it is a view this
// block is skipped. Payload/envelope TEXT columns are cast to JSONB defensively
// so a malformed value can never abort the upgrade.
const MIGRATE_AND_RENAME_LEGACY_TABLE = `
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = 'lt_escalations' AND c.relkind = 'r' AND n.nspname = 'public'
  ) THEN
    CREATE OR REPLACE FUNCTION pg_temp.lt_try_jsonb(t text) RETURNS jsonb AS $fn$
      BEGIN
        IF t IS NULL OR t = '' THEN RETURN NULL; END IF;
        RETURN t::jsonb;
      EXCEPTION WHEN others THEN
        RETURN to_jsonb(t);
      END;
    $fn$ LANGUAGE plpgsql IMMUTABLE;

    INSERT INTO public.hmsh_escalations
      (id, namespace, app_id, type, subtype, description, status, priority,
       task_id, origin_id, parent_id, workflow_id, task_queue, workflow_type,
       role, assigned_to, assigned_until, claim_expires_at, resolved_at, claimed_at,
       created_by, envelope, metadata, escalation_payload, resolver_payload,
       trace_id, span_id, created_at, updated_at)
    SELECT
      id, 'hmsh', 'hmsh', type, subtype, description, status, priority,
      task_id::text, origin_id, parent_id, workflow_id, task_queue, workflow_type,
      role, assigned_to, assigned_until, assigned_until, resolved_at, claimed_at,
      created_by::text,
      pg_temp.lt_try_jsonb(envelope),
      metadata,
      pg_temp.lt_try_jsonb(escalation_payload),
      pg_temp.lt_try_jsonb(resolver_payload),
      trace_id, span_id, created_at, updated_at
    FROM public.lt_escalations
    ON CONFLICT (id) DO NOTHING;

    -- Preserve the originals as a recoverable backup (rows already migrated).
    -- If a backup already exists from a prior conversion, the current table is
    -- redundant and is dropped instead of clobbering the backup.
    IF EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = 'lt_escalations_legacy' AND n.nspname = 'public'
    ) THEN
      DROP TABLE public.lt_escalations CASCADE;
    ELSE
      ALTER TABLE public.lt_escalations RENAME TO lt_escalations_legacy;
    END IF;
  END IF;
END $$;`;

// `available` mirrors the legacy isEffectivelyClaimed/isAvailable heuristic so
// existing `SELECT *` consumers are unaffected; the columns are additive.
//
// `ended_at` is the instant the row left the live set: resolve stamps
// resolved_at in its guarded transition; cancel and expire stamp only
// updated_at in theirs, and no long-tail write path touches a terminal row
// afterward, so COALESCE(resolved_at, updated_at) is the transition instant
// for all three terminal statuses. (The SDK's updateEscalation /
// appendEscalationMilestones carry no status guard, so a post-terminal touch
// WOULD skew a cancelled/expired end — documented contract, not enforced.)
// Analytics SQL inlines the equivalent expression rather than reading this
// column (so non-default liveStatuses compose and the partial index predicate
// stays provable); the view column serves external and debugging consumers.
// If the SDK ever ships a physical ended_at column, the SELECT * expansion
// collides with this alias — remediation is dropping the view-level column
// and reading the (strictly better) real one.
//
// DROP+CREATE (not CREATE OR REPLACE) because the base table's column set
// moves with SDK migrations: REPLACE re-expands SELECT * and errors the
// moment a new base column lands before the computed aliases. The swap runs
// inside the install transaction, so readers see the old view or the new
// one, never a gap.
const CREATE_COMPAT_VIEW = `
DROP VIEW IF EXISTS public.lt_escalations;
CREATE VIEW public.lt_escalations AS
  SELECT *,
    (assigned_to IS NULL OR assigned_until IS NULL OR assigned_until <= NOW()) AS available,
    (CASE WHEN status <> 'pending' THEN COALESCE(resolved_at, updated_at) END) AS ended_at
  FROM public.hmsh_escalations;`;

// Index ownership — hmsh 0.25.0 ships the general aggregate indexes on
// hmsh_escalations (idx_hmsh_esc_stats_pending covers the pending backlog
// incl. assigned_to/assigned_until; _stats_created and _stats_resolved bound
// the created/resolved windows). Long-tail keeps exactly TWO app-layer indexes:
//
//   idx_hmsh_esc_resolved_cover (role, resolved_at DESC, claimed_at, created_at)
//     WHERE status = 'resolved'
//     Serves STATION_PERIOD_METRICS_SQL: the (role, resolved_at ≥ window)
//     prefix bounds each station's percentile scan to its own window, and the
//     trailing claimed_at/created_at feed PERCENTILE_CONT(resolved_at -
//     claimed_at) and (claimed_at - created_at) from the index.
//
//   idx_hmsh_esc_ended_at ((COALESCE(resolved_at, updated_at)))
//     WHERE status <> 'pending'
//     Serves the analytics interval scans (aggregate-sql.ts): dwell and
//     past-membership need "terminal rows whose end instant is after the
//     window/asOf" — without this, every such query scans all terminal
//     history, growing without bound. Write cost is the cheapest possible:
//     inserts are 'pending' (excluded by the predicate), so exactly one
//     index write occurs per row, at its terminal transition.
//
// Everything else this branch once created is dropped below: the pending
// index duplicated _stats_pending, and the claimed cover had no consuming
// query — both were pure write amplification on the hot claim/resolve path.

// ── Drops: superseded or branch-era-only names (idempotent no-ops elsewhere) ─

const DROP_OLD_RESOLVED_INDEX = `
DROP INDEX IF EXISTS idx_hmsh_escalations_role_resolved_at`;

const DROP_OLD_CLAIMED_INDEX = `
DROP INDEX IF EXISTS idx_hmsh_escalations_role_claimed_at`;

const DROP_SUPERSEDED_PENDING_INDEX = `
DROP INDEX IF EXISTS idx_hmsh_esc_pending_role_created`;

const DROP_UNCONSUMED_CLAIMED_COVER_INDEX = `
DROP INDEX IF EXISTS idx_hmsh_esc_claimed_cover`;

// ── The app-layer indexes (built via ensureAppIndex) ────────────────────────

const ENSURE_RESOLVED_COVER_INDEX = `\
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_hmsh_esc_resolved_cover
  ON public.hmsh_escalations (role, resolved_at DESC, claimed_at, created_at)
  WHERE status = 'resolved'`;

const ENSURE_ENDED_AT_INDEX = `\
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_hmsh_esc_ended_at
  ON public.hmsh_escalations ((COALESCE(resolved_at, updated_at)))
  WHERE status <> 'pending'`;
