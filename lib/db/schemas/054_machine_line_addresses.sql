-- Migration 054: Learned machine addresses on the line registry
--
-- A line that learns its machines' addresses keeps them on its own row:
-- station id to address, written by the replica that leads the line and
-- read by the one that takes it over. The addresses are runtime state, so
-- a write leaves version and updated_at as they are, and deleting the line
-- removes them with it.

ALTER TABLE lt_machine_lines ADD COLUMN IF NOT EXISTS addresses JSONB NOT NULL DEFAULT '{}'::jsonb;
