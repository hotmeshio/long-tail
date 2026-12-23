/**
 * $1=name $2=holder $3=state $4=roles $5=last_pass_at $6=last_ok_at
 * $7=last_error $8=consecutive_failures $9=counts $10=site_id $11=fleet_id
 * $12=last_woken_by
 * A new holder reports no pass yet, so the last pass times and reason carry over.
 */
export const UPSERT_BROKER_STATUS = `\
INSERT INTO lt_brokers
  (name, holder, state, roles, last_pass_at, last_ok_at, last_error, consecutive_failures, counts, site_id, fleet_id, last_woken_by, updated_at)
VALUES ($1, $2, $3, $4::text[], $5, $6, $7, $8, $9::jsonb, $10, $11, $12, NOW())
ON CONFLICT (name) DO UPDATE SET
  holder = EXCLUDED.holder,
  state = EXCLUDED.state,
  roles = EXCLUDED.roles,
  last_pass_at = COALESCE(EXCLUDED.last_pass_at, lt_brokers.last_pass_at),
  last_ok_at = COALESCE(EXCLUDED.last_ok_at, lt_brokers.last_ok_at),
  last_error = EXCLUDED.last_error,
  consecutive_failures = EXCLUDED.consecutive_failures,
  counts = EXCLUDED.counts,
  site_id = EXCLUDED.site_id,
  fleet_id = EXCLUDED.fleet_id,
  last_woken_by = COALESCE(EXCLUDED.last_woken_by, lt_brokers.last_woken_by),
  updated_at = NOW()
`;

/** The table holds one row per declared broker, so the cap is never met in practice. */
export const LIST_BROKER_STATUS = `\
SELECT b.name, b.holder, b.state, b.roles, b.site_id, b.fleet_id, b.last_pass_at, b.last_ok_at, b.last_error,
       b.consecutive_failures, b.counts, b.last_woken_by, b.updated_at,
       p.position, p.updated_at AS position_at
FROM lt_brokers b
LEFT JOIN lt_broker_positions p ON p.name = b.name
ORDER BY b.name
LIMIT 500
`;

/** $1=declared names. Rows for brokers the holder no longer declares. */
export const DELETE_UNDECLARED_BROKERS = `DELETE FROM lt_brokers WHERE NOT (name = ANY($1::text[]))`;

/** $1=holder. A holder that stops cleanly takes its rows with it. */
export const DELETE_HOLDER_BROKERS = `DELETE FROM lt_brokers WHERE holder = $1`;

export const ROLES_PRESENT = `SELECT role FROM lt_roles WHERE role = ANY($1::text[])`;

/**
 * $1=names. Take a new term for each broker, creating its row when absent.
 * A save under an older term matches nothing from here on.
 */
export const CLAIM_BROKER_TERMS = `\
INSERT INTO lt_broker_positions (name)
SELECT unnest($1::text[])
ON CONFLICT (name) DO UPDATE SET term = lt_broker_positions.term + 1
RETURNING name, term, position
`;

/** $1=name $2=term $3=position $4=holder. Lands only under the term the holder claimed. */
export const SAVE_BROKER_POSITION = `\
UPDATE lt_broker_positions
SET position = $3::jsonb, holder = $4, updated_at = NOW()
WHERE name = $1 AND term = $2
`;

/** $1=name $2=position. Replace the position and end the current term in one write. */
export const RESET_BROKER_POSITION = `\
INSERT INTO lt_broker_positions (name, position, updated_at)
VALUES ($1, $2::jsonb, NOW())
ON CONFLICT (name) DO UPDATE SET
  position = EXCLUDED.position,
  term = lt_broker_positions.term + 1,
  holder = NULL,
  updated_at = NOW()
`;

/** $1=channel $2=payload. */
export const SEND_BROKER_SIGNAL = `SELECT pg_notify($1, $2)`;
