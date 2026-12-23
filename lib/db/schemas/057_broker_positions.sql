-- ─── Broker positions ────────────────────────────────────────────────────────
-- Where a broker has read to in a source outside Long Tail: a cursor, an
-- offset, a last-seen id. Kept apart from lt_brokers, whose rows leave with a
-- holder that stops, so a position outlives every handoff. `term` fences the
-- writes: a holder claims a new term when it takes the lock, and a save only
-- lands under the term it claimed.

CREATE TABLE IF NOT EXISTS lt_broker_positions (
  name       TEXT PRIMARY KEY,
  term       BIGINT NOT NULL DEFAULT 1,
  position   JSONB,
  holder     TEXT,
  updated_at TIMESTAMPTZ
);
