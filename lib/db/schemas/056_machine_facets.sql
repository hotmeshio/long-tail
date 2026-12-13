-- ─── Machine facets ──────────────────────────────────────────────────────────
-- A fleet that names `facets` has every row for one of its machines carry those
-- tags as metadata, from the registry. lt_machine_facets holds each machine's
-- chosen tags; a trigger on the registry keeps it current and, in the same
-- transaction, brings that machine's pending rows up to date. A trigger on
-- hmsh_escalations (installed once HotMesh has created the table) stamps a row
-- as it is written. Fleets without `facets` hold no rows here.

CREATE TABLE IF NOT EXISTS lt_machine_facets (
  site_id    TEXT NOT NULL,
  fleet_id   TEXT NOT NULL,
  machine_id TEXT NOT NULL,
  facets     JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (site_id, fleet_id, machine_id)
);

-- Recompute one fleet's facets from its definition; machines whose facets
-- changed have their pending rows updated. A tag the fleet names that a machine
-- no longer has is removed from those rows.
CREATE OR REPLACE FUNCTION lt_machine_facets_refresh(p_site TEXT, p_fleet TEXT, p_definition JSONB, p_enabled BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  keys    JSONB := CASE WHEN jsonb_typeof(p_definition->'facets') = 'array' THEN p_definition->'facets' ELSE '[]'::jsonb END;
  changed JSONB;
BEGIN
  WITH desired AS (
    SELECT m->>'machineId' AS machine_id,
           (SELECT COALESCE(jsonb_object_agg(k.key, t.tags->k.key), '{}'::jsonb)
              FROM jsonb_array_elements_text(keys) AS k(key)
             WHERE t.tags ? k.key) AS facets
    FROM jsonb_array_elements(
           CASE WHEN p_enabled AND jsonb_array_length(keys) > 0 AND jsonb_typeof(p_definition->'machines') = 'array'
                THEN p_definition->'machines' ELSE '[]'::jsonb END) AS m
    CROSS JOIN LATERAL (
      SELECT jsonb_build_object('site', p_site)
        || CASE WHEN COALESCE(m->>'line', '') <> '' THEN jsonb_build_object('line', m->'line') ELSE '{}'::jsonb END
        || CASE WHEN COALESCE(m->>'process', '') <> '' THEN jsonb_build_object('process', m->'process') ELSE '{}'::jsonb END
        || CASE WHEN jsonb_typeof(m->'attributes') = 'object' THEN m->'attributes' ELSE '{}'::jsonb END AS tags
    ) AS t
  ),
  dropped AS (
    DELETE FROM lt_machine_facets f
    WHERE f.site_id = p_site AND f.fleet_id = p_fleet
      AND NOT EXISTS (SELECT 1 FROM desired d WHERE d.machine_id = f.machine_id)
  ),
  written AS (
    INSERT INTO lt_machine_facets (site_id, fleet_id, machine_id, facets)
    SELECT p_site, p_fleet, machine_id, facets FROM desired
    ON CONFLICT (site_id, fleet_id, machine_id) DO UPDATE
      SET facets = EXCLUDED.facets, updated_at = NOW()
      WHERE lt_machine_facets.facets IS DISTINCT FROM EXCLUDED.facets
    RETURNING machine_id, facets
  )
  SELECT jsonb_agg(jsonb_build_object('machine_id', machine_id, 'facets', facets)) INTO changed FROM written;

  IF changed IS NULL OR to_regclass('public.hmsh_escalations') IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.hmsh_escalations e
  SET metadata = (e.metadata - ARRAY(SELECT k FROM jsonb_array_elements_text(keys) AS k WHERE NOT c.facets ? k)) || c.facets,
      updated_at = NOW()
  FROM jsonb_to_recordset(changed) AS c(machine_id TEXT, facets JSONB)
  WHERE e.status = 'pending'
    AND e.metadata @> jsonb_build_object('siteId', p_site, 'machineId', c.machine_id)
    AND COALESCE(e.metadata->>'fleetId', e.metadata->>'lineId') = p_fleet;
END $$;

CREATE OR REPLACE FUNCTION lt_machine_facets_sync() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM lt_machine_facets WHERE site_id = OLD.site_id AND fleet_id = OLD.line_id;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.definition IS NOT DISTINCT FROM OLD.definition AND NEW.enabled = OLD.enabled THEN
    RETURN NULL;
  END IF;
  PERFORM lt_machine_facets_refresh(NEW.site_id, NEW.line_id, NEW.definition, NEW.enabled);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS lt_machine_facets_sync ON lt_machine_lines;
CREATE TRIGGER lt_machine_facets_sync
  AFTER INSERT OR UPDATE OR DELETE ON lt_machine_lines
  FOR EACH ROW EXECUTE FUNCTION lt_machine_facets_sync();

-- Stamp a machine row as it is written: one primary-key lookup, for rows that name a machine.
CREATE OR REPLACE FUNCTION lt_machine_facets_stamp() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  f JSONB;
BEGIN
  SELECT facets INTO f FROM lt_machine_facets
  WHERE site_id = NEW.metadata->>'siteId'
    AND fleet_id = COALESCE(NEW.metadata->>'fleetId', NEW.metadata->>'lineId')
    AND machine_id = NEW.metadata->>'machineId';
  IF f IS NOT NULL THEN
    NEW.metadata := NEW.metadata || f;
  END IF;
  RETURN NEW;
END $$;

-- Fleets already stored.
SELECT lt_machine_facets_refresh(site_id, line_id, definition, enabled) FROM lt_machine_lines;
