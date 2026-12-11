-- ─── Governors ───────────────────────────────────────────────────────────────
-- The fleet a broker governs, when a fleet declares it as a governor. For
-- display, like the rest of the table.

ALTER TABLE lt_brokers ADD COLUMN IF NOT EXISTS site_id TEXT;
ALTER TABLE lt_brokers ADD COLUMN IF NOT EXISTS fleet_id TEXT;
