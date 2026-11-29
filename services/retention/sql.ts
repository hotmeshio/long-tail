const ACTIVE = `('running', 'paused', 'cancelling')`;

// ── Sessions ─────────────────────────────────────────────────────────────────

export const INSERT_SESSION = `\
INSERT INTO lt_retention_sessions (
  id, kind, schedule_id, plan_id, app_id, as_of, status, pause_reason,
  plan, scope, summary, pacing, progress, planned, instance, started_by,
  error, heartbeat_at, finished_at
) VALUES (
  $1, $2, $3, $4, $5, $6, $7::text, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
  NOW(), CASE WHEN $7::text NOT IN ${ACTIVE} THEN NOW() END
)
RETURNING *`;

/**
 * Save a session's progress and heartbeat. Clears the command it applied,
 * unless a newer one arrived, and returns whatever command now waits.
 */
export const SAVE_SESSION = `\
UPDATE lt_retention_sessions
   SET status = $2,
       pause_reason = $3,
       progress = $4,
       deleted = $5,
       attributes_deleted = $6,
       batches = $7,
       requested_command = CASE WHEN requested_command = $8::text THEN NULL ELSE requested_command END,
       heartbeat_at = NOW(),
       updated_at = NOW()
 WHERE id = $1 AND status IN ${ACTIVE}
RETURNING requested_command`;

export const READ_COMMAND = `\
SELECT requested_command FROM lt_retention_sessions
 WHERE id = $1 AND status IN ${ACTIVE}`;

export const FINISH_SESSION = `\
UPDATE lt_retention_sessions
   SET status = $2,
       error = $3,
       progress = $4,
       deleted = $5,
       attributes_deleted = $6,
       batches = $7,
       pause_reason = NULL,
       requested_command = NULL,
       heartbeat_at = NOW(),
       finished_at = NOW(),
       updated_at = NOW()
 WHERE id = $1 AND status IN ${ACTIVE}
RETURNING *`;

/** Ask an active session to pause, resume or cancel. The guard is the transition each command allows. */
export const REQUEST_COMMAND = `\
UPDATE lt_retention_sessions
   SET requested_command = $2::text, updated_at = NOW()
 WHERE id = $1
   AND (
     ($2::text = 'pause' AND status IN ('running', 'paused'))
     OR ($2::text = 'resume' AND status = 'paused')
     OR ($2::text = 'cancel' AND status IN ${ACTIVE})
   )
RETURNING *`;

/** Take over an interrupted session. The singleton index refuses it while another is active. */
export const TAKE_OVER_SESSION = `\
UPDATE lt_retention_sessions
   SET status = 'running',
       requested_command = NULL,
       pause_reason = NULL,
       error = NULL,
       finished_at = NULL,
       instance = $2,
       heartbeat_at = NOW(),
       updated_at = NOW()
 WHERE id = $1 AND status = 'interrupted'
RETURNING *`;

/** Mark active sessions interrupted when their heartbeat is stale and no backend holds the lock. */
export const INTERRUPT_STALE_SESSIONS = `\
UPDATE lt_retention_sessions
   SET status = 'interrupted',
       requested_command = NULL,
       finished_at = NOW(),
       updated_at = NOW()
 WHERE status IN ${ACTIVE}
   AND heartbeat_at < NOW() - make_interval(secs => $1::double precision / 1000)
   AND NOT EXISTS (
     SELECT 1 FROM pg_locks
      WHERE locktype = 'advisory' AND granted
        AND classid = $2::oid AND objid = $3::oid AND objsubid = 2
   )
RETURNING *`;

export const GET_SESSION = `\
SELECT * FROM lt_retention_sessions WHERE id = $1`;

export const GET_ACTIVE_SESSION = `\
SELECT * FROM lt_retention_sessions WHERE status IN ${ACTIVE} LIMIT 1`;

const SESSION_FILTER = `\
 WHERE ($1::text IS NULL OR status = $1::text)
   AND ($2::text IS NULL OR kind = $2::text)
   AND ($3::uuid IS NULL OR schedule_id = $3)`;

/** One history page, newest first. */
export const LIST_SESSIONS = `\
SELECT * FROM lt_retention_sessions
${SESSION_FILTER}
 ORDER BY started_at DESC, id DESC
 LIMIT $4 OFFSET $5`;

/** How many sessions the same filters match. */
export const COUNT_SESSIONS = `\
SELECT count(*)::int AS total FROM lt_retention_sessions
${SESSION_FILTER}`;

// ── Locks ────────────────────────────────────────────────────────────────────

export const TRY_SESSION_LOCK = `SELECT pg_try_advisory_lock($1, $2) AS locked`;
export const RELEASE_SESSION_LOCK = `SELECT pg_advisory_unlock($1, $2)`;
export const BACKEND_PID = `SELECT pg_backend_pid() AS pid`;

// ── Schedules ────────────────────────────────────────────────────────────────

export const INSERT_SCHEDULE = `\
INSERT INTO lt_retention_schedules (
  name, app_id, scope, cron, max_rows_per_run, pacing, enabled, cron_job_id,
  source_session_id, created_by
) VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, $9)
RETURNING *`;

/** Update a schedule and swap its cron job id in one statement, returning the replaced id. */
export const UPDATE_SCHEDULE = `\
UPDATE lt_retention_schedules s
   SET name = $2,
       scope = $3,
       cron = $4,
       max_rows_per_run = $5,
       pacing = $6,
       enabled = $7,
       cron_job_id = $8,
       consecutive_failures = CASE WHEN $7::boolean AND NOT prev.enabled THEN 0 ELSE s.consecutive_failures END,
       updated_at = NOW()
  FROM (SELECT id, enabled, cron_job_id FROM lt_retention_schedules WHERE id = $1 FOR UPDATE) prev
 WHERE s.id = prev.id
RETURNING s.*, prev.cron_job_id AS replaced_job_id`;

export const DELETE_SCHEDULE = `\
DELETE FROM lt_retention_schedules WHERE id = $1 RETURNING *`;

export const GET_SCHEDULE = `\
SELECT * FROM lt_retention_schedules WHERE id = $1`;

export const GET_SCHEDULE_BY_JOB = `\
SELECT * FROM lt_retention_schedules WHERE cron_job_id = $1 AND enabled`;

/** Schedules with the status of their last session. */
export const LIST_SCHEDULES = `\
SELECT s.*, l.status AS last_status, l.started_at AS last_run_at
  FROM lt_retention_schedules s
  LEFT JOIN lt_retention_sessions l ON l.id = s.last_session_id
 ORDER BY s.created_at DESC`;

export const GET_SCHEDULE_WITH_LAST = `\
SELECT s.*, l.status AS last_status, l.started_at AS last_run_at
  FROM lt_retention_schedules s
  LEFT JOIN lt_retention_sessions l ON l.id = s.last_session_id
 WHERE s.id = $1`;

export const LIST_ENABLED_SCHEDULES = `\
SELECT * FROM lt_retention_schedules WHERE enabled ORDER BY created_at`;

export const RECORD_SCHEDULE_JOB = `\
UPDATE lt_retention_schedules SET cron_job_id = $2, updated_at = NOW()
 WHERE id = $1 AND enabled AND cron_job_id IS NOT DISTINCT FROM $3
RETURNING *`;

/**
 * Record a fire's outcome: the last session, the failure streak, and the
 * schedule turning itself off at the limit. Returns whether it was enabled before.
 */
export const RECORD_SCHEDULE_OUTCOME = `\
UPDATE lt_retention_schedules s
   SET last_session_id = $2,
       consecutive_failures = CASE
         WHEN $3::text = 'completed' THEN 0
         WHEN $3::text = 'failed' THEN s.consecutive_failures + 1
         ELSE s.consecutive_failures END,
       enabled = CASE
         WHEN $3::text = 'failed' AND s.consecutive_failures + 1 >= $4::int THEN false
         ELSE s.enabled END,
       cron_job_id = CASE
         WHEN $3::text = 'failed' AND s.consecutive_failures + 1 >= $4::int THEN NULL
         ELSE s.cron_job_id END,
       updated_at = NOW()
  FROM (SELECT id, enabled, cron_job_id FROM lt_retention_schedules WHERE id = $1 FOR UPDATE) prev
 WHERE s.id = prev.id
RETURNING s.*, prev.enabled AS was_enabled, prev.cron_job_id AS replaced_job_id`;

export const SCHEDULE_COUNTS = `\
SELECT count(*)::int AS total, count(*) FILTER (WHERE enabled)::int AS enabled
  FROM lt_retention_schedules`;
