-- ─── Broker wake reason ──────────────────────────────────────────────────────
-- Why the last pass ran (start, event, interval, again, retry, wake). For
-- display, like the rest of lt_brokers.

ALTER TABLE lt_brokers ADD COLUMN IF NOT EXISTS last_woken_by TEXT;
