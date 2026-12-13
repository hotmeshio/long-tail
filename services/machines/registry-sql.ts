/**
 * The line registry's statements. Every write is one statement: the
 * version advances in the same UPDATE that changes the row, and a version
 * check rides the WHERE so a stale writer gets zero rows back.
 */

import { ROW_TYPE } from './contracts';

export const LINE_SOURCE = { CODE: 'code', API: 'api' } as const;

const COLUMNS = 'site_id, line_id, definition, source, version, enabled, search_text, created_at, updated_at';

/** An API write: insert, or replace and advance the version; $5 non-null requires that version. An unchanged definition writes nothing. */
export const UPSERT_API_LINE = `
  INSERT INTO lt_machine_lines (site_id, line_id, definition, source, search_text)
  VALUES ($1, $2, $3::jsonb, '${LINE_SOURCE.API}', $4)
  ON CONFLICT (site_id, line_id) DO UPDATE
    SET definition = EXCLUDED.definition,
        source = '${LINE_SOURCE.API}',
        search_text = EXCLUDED.search_text,
        enabled = true,
        version = lt_machine_lines.version + 1,
        updated_at = NOW()
    WHERE ($5::int IS NULL OR lt_machine_lines.version = $5::int)
      AND (lt_machine_lines.definition IS DISTINCT FROM EXCLUDED.definition
           OR lt_machine_lines.source <> '${LINE_SOURCE.API}'
           OR NOT lt_machine_lines.enabled)
  RETURNING ${COLUMNS}`;

/** A db-owned code line: first writer wins, an existing row is left as it is. */
export const SEED_CODE_LINE = `
  INSERT INTO lt_machine_lines (site_id, line_id, definition, source, search_text)
  VALUES ($1, $2, $3::jsonb, '${LINE_SOURCE.CODE}', $4)
  ON CONFLICT (site_id, line_id) DO NOTHING
  RETURNING ${COLUMNS}`;

/** A code-owned code line: written only when the definition or the owner differs, one version per change. */
export const APPLY_CODE_LINE = `
  INSERT INTO lt_machine_lines (site_id, line_id, definition, source, search_text)
  VALUES ($1, $2, $3::jsonb, '${LINE_SOURCE.CODE}', $4)
  ON CONFLICT (site_id, line_id) DO UPDATE
    SET definition = EXCLUDED.definition,
        source = '${LINE_SOURCE.CODE}',
        search_text = EXCLUDED.search_text,
        enabled = true,
        version = lt_machine_lines.version + 1,
        updated_at = NOW()
    WHERE lt_machine_lines.definition IS DISTINCT FROM EXCLUDED.definition
       OR lt_machine_lines.source <> '${LINE_SOURCE.CODE}'
       OR NOT lt_machine_lines.enabled
  RETURNING ${COLUMNS}`;

export const GET_LINE = `SELECT ${COLUMNS} FROM lt_machine_lines WHERE site_id = $1 AND line_id = $2`;

/** The fleet's row, locked until the transaction ends: concurrent changes to it wait their turn. */
export const LOCK_LINE = `${GET_LINE} FOR UPDATE`;

/** The fleet's rules, changed under the lock at boot: its definition, one version on, its owner kept. */
export const WRITE_LOCKED_RULES = `
  UPDATE lt_machine_lines
  SET definition = $3::jsonb,
      search_text = $4,
      version = version + 1,
      updated_at = NOW()
  WHERE site_id = $1 AND line_id = $2
  RETURNING ${COLUMNS}`;

/** A change made under the lock: the new definition, one version on. */
export const WRITE_LOCKED_LINE = `
  UPDATE lt_machine_lines
  SET definition = $3::jsonb,
      source = '${LINE_SOURCE.API}',
      search_text = $4,
      enabled = true,
      version = version + 1,
      updated_at = NOW()
  WHERE site_id = $1 AND line_id = $2
  RETURNING ${COLUMNS}`;

export const DELETE_LINE = `DELETE FROM lt_machine_lines WHERE site_id = $1 AND line_id = $2 RETURNING ${COLUMNS}`;

export const LIST_ENABLED_LINES = `SELECT ${COLUMNS} FROM lt_machine_lines WHERE enabled ORDER BY site_id, line_id`;

export const LIST_CODE_LINES = `SELECT site_id, line_id FROM lt_machine_lines WHERE source = '${LINE_SOURCE.CODE}'`;

const ON_LINE = `e.key IN (SELECT m->>'machineId' FROM jsonb_array_elements(l.definition->'machines') AS m)`;

/** The addresses a line learned, for the stations it still has: $1 site, $2 line. */
export const LOAD_LINE_ADDRESSES = `
  SELECT e.key AS machine_id, e.value AS address
  FROM lt_machine_lines l, jsonb_each_text(l.addresses) AS e
  WHERE l.site_id = $1 AND l.line_id = $2 AND ${ON_LINE}`;

/**
 * Bind $4 (address) to $3 (station) in one statement: the address leaves any
 * other station, and stations the line no longer has are dropped. Matches no
 * row when the station is not on the line.
 */
export const BIND_LINE_ADDRESS = `
  UPDATE lt_machine_lines l
  SET addresses = COALESCE((
        SELECT jsonb_object_agg(e.key, e.value)
        FROM jsonb_each_text(l.addresses) AS e
        WHERE e.value <> $4::text AND ${ON_LINE}
      ), '{}'::jsonb) || jsonb_build_object($3::text, $4::text)
  WHERE l.site_id = $1 AND l.line_id = $2
    AND l.definition->'machines' @> jsonb_build_array(jsonb_build_object('machineId', $3::text))
  RETURNING l.line_id`;

/** The kinds of pending rows the index counts, in the order the health CTE projects them. */
export const HEALTH_ROW_TYPES = [
  ROW_TYPE.MACHINE_OFFLINE, ROW_TYPE.MACHINE_QUIET, ROW_TYPE.ALARM,
  ROW_TYPE.HANDOFF_ERROR, ROW_TYPE.CONTRACT_VIOLATION, ROW_TYPE.MACHINE_REGISTRATION,
  ROW_TYPE.HANDOFF, ROW_TYPE.MACHINE_COMMAND,
] as const;

const PENDING = 'pending';

/** Pending rows per line, counted by kind: $1 is the list of row types. */
const HEALTH_CTE = `
  health AS (
    SELECT metadata->>'siteId' AS site_id, COALESCE(metadata->>'fleetId', metadata->>'lineId') AS line_id,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.MACHINE_OFFLINE}')::int AS offline,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.MACHINE_QUIET}')::int AS quiet,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.ALARM}')::int AS alarms,
      COUNT(*) FILTER (WHERE type IN ('${ROW_TYPE.HANDOFF_ERROR}', '${ROW_TYPE.CONTRACT_VIOLATION}', '${ROW_TYPE.MACHINE_REGISTRATION}'))::int AS people,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.HANDOFF}')::int AS handoff,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.MACHINE_COMMAND}')::int AS command
    FROM public.lt_escalations
    WHERE status = '${PENDING}' AND type = ANY($1::text[]) AND metadata ? 'siteId' AND (metadata ? 'fleetId' OR metadata ? 'lineId')
    GROUP BY 1, 2
  ),
  lines AS (
    SELECT l.${COLUMNS.split(', ').join(', l.')},
      COALESCE(h.offline, 0) AS offline, COALESCE(h.quiet, 0) AS quiet, COALESCE(h.alarms, 0) AS alarms,
      COALESCE(h.people, 0) AS people, COALESCE(h.handoff, 0) AS handoff, COALESCE(h.command, 0) AS command,
      (COALESCE(h.offline, 0) + COALESCE(h.alarms, 0) + COALESCE(h.people, 0)) > 0 AS attention
    FROM lt_machine_lines l
    LEFT JOIN health h ON h.site_id = l.site_id AND h.line_id = l.line_id
    WHERE l.enabled
  )`;

/** The index's order, by name; attention first within each. */
export const LINE_ORDER: Record<string, string> = {
  attention: 'attention DESC, (offline + alarms + people) DESC, site_id, line_id',
  site: "site_id, (definition->>'stage')::int NULLS LAST, line_id",
  updated: 'updated_at DESC, site_id, line_id',
};

/**
 * One page of the index: $1 row types, $2 search pattern or null, $3 site
 * or null, $4 attention or null, $5 limit, $6 offset, $7 line or null, $8
 * a production line its machines name or null. The total rides every row as a window count.
 */
export function listLinesSql(order: string): string {
  return `
  WITH ${HEALTH_CTE}
  SELECT *, COUNT(*) OVER() AS total
  FROM lines
  WHERE ($2::text IS NULL OR search_text ILIKE $2 ESCAPE '\\')
    AND ($3::text IS NULL OR site_id = $3)
    AND ($4::boolean IS NULL OR attention = $4)
    AND ($7::text IS NULL OR line_id = $7)
    AND ($8::text IS NULL OR definition->'machines' @> jsonb_build_array(jsonb_build_object('line', $8::text)))
  ORDER BY ${order}
  LIMIT $5 OFFSET $6`;
}

/** Every site, with its lines and how many need attention: $1 row types. */
export const LIST_SITES = `
  WITH ${HEALTH_CTE}
  SELECT site_id, COUNT(*)::int AS lines, COUNT(*) FILTER (WHERE attention)::int AS attention
  FROM lines
  GROUP BY site_id
  ORDER BY site_id`;

/** Every production line machines name, per site, with its fleets and how many need attention: $1 row types. */
export const LIST_SITE_LINES = `
  WITH ${HEALTH_CTE}
  SELECT site_id, m->>'line' AS line, COUNT(DISTINCT line_id)::int AS fleets,
    COUNT(DISTINCT line_id) FILTER (WHERE attention)::int AS attention
  FROM lines, jsonb_array_elements(definition->'machines') AS m
  WHERE m ? 'line'
  GROUP BY 1, 2
  ORDER BY 1, 2`;
