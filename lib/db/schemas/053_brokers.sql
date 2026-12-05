-- ─── Brokers ─────────────────────────────────────────────────────────────────
-- One row per declared broker, written by the container that holds the broker
-- lock. For display: the lock decides who runs, this table never does.

CREATE TABLE IF NOT EXISTS lt_brokers (
  name                 TEXT PRIMARY KEY,
  holder               TEXT NOT NULL,
  state                TEXT NOT NULL,
  roles                TEXT[] NOT NULL DEFAULT '{}',
  last_pass_at         TIMESTAMPTZ,
  last_ok_at           TIMESTAMPTZ,
  last_error           TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  counts               JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
