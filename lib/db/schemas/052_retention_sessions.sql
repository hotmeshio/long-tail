-- Guided retention: recurring cleanups and the deletion sessions that run them.
-- One session is active at a time, enforced by a unique index over active rows.

CREATE TABLE IF NOT EXISTS lt_retention_schedules (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                 TEXT NOT NULL,
  app_id               TEXT NOT NULL,
  scope                JSONB NOT NULL,
  cron                 TEXT NOT NULL,
  max_rows_per_run     INTEGER NOT NULL,
  pacing               JSONB NOT NULL,
  enabled              BOOLEAN NOT NULL DEFAULT true,
  cron_job_id          TEXT,
  source_session_id    UUID,
  last_session_id      UUID,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_by           TEXT NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lt_retention_schedules_cron_job
  ON lt_retention_schedules (cron_job_id) WHERE cron_job_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lt_retention_sessions (
  id                 UUID PRIMARY KEY,
  kind               TEXT NOT NULL CHECK (kind IN ('manual', 'scheduled')),
  schedule_id        UUID REFERENCES lt_retention_schedules (id) ON DELETE SET NULL,
  plan_id            TEXT NOT NULL CONSTRAINT lt_retention_sessions_plan_id_key UNIQUE,
  app_id             TEXT NOT NULL,
  as_of              TIMESTAMPTZ NOT NULL,
  status             TEXT NOT NULL CHECK (status IN (
                       'running', 'paused', 'cancelling', 'completed',
                       'cancelled', 'failed', 'interrupted', 'skipped')),
  requested_command  TEXT CHECK (requested_command IN ('pause', 'resume', 'cancel')),
  pause_reason       TEXT,
  plan               JSONB NOT NULL,
  scope              JSONB NOT NULL,
  summary            JSONB NOT NULL,
  pacing             JSONB NOT NULL,
  progress           JSONB NOT NULL,
  planned            BIGINT NOT NULL DEFAULT 0,
  deleted            BIGINT NOT NULL DEFAULT 0,
  attributes_deleted BIGINT NOT NULL DEFAULT 0,
  batches            BIGINT NOT NULL DEFAULT 0,
  error              TEXT,
  instance           TEXT,
  started_by         TEXT NOT NULL,
  started_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  heartbeat_at       TIMESTAMPTZ,
  finished_at        TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lt_retention_sessions_singleton
  ON lt_retention_sessions ((true)) WHERE status IN ('running', 'paused', 'cancelling');

CREATE INDEX IF NOT EXISTS idx_lt_retention_sessions_history
  ON lt_retention_sessions (started_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_lt_retention_sessions_schedule
  ON lt_retention_sessions (schedule_id, started_at DESC) WHERE schedule_id IS NOT NULL;
