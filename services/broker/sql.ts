/**
 * $1=name $2=holder $3=state $4=roles $5=last_pass_at $6=last_ok_at
 * $7=last_error $8=consecutive_failures $9=counts $10=site_id $11=fleet_id
 * A new holder reports no pass yet, so the last pass times carry over.
 */
export const UPSERT_BROKER_STATUS = `\
INSERT INTO lt_brokers
  (name, holder, state, roles, last_pass_at, last_ok_at, last_error, consecutive_failures, counts, site_id, fleet_id, updated_at)
VALUES ($1, $2, $3, $4::text[], $5, $6, $7, $8, $9::jsonb, $10, $11, NOW())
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
  updated_at = NOW()
`;

/** The table holds one row per declared broker, so the cap is never met in practice. */
export const LIST_BROKER_STATUS = `\
SELECT name, holder, state, roles, site_id, fleet_id, last_pass_at, last_ok_at, last_error, consecutive_failures, counts, updated_at
FROM lt_brokers
ORDER BY name
LIMIT 500
`;

/** $1=declared names. Rows for brokers the holder no longer declares. */
export const DELETE_UNDECLARED_BROKERS = `DELETE FROM lt_brokers WHERE NOT (name = ANY($1::text[]))`;

/** $1=holder. A holder that stops cleanly takes its rows with it. */
export const DELETE_HOLDER_BROKERS = `DELETE FROM lt_brokers WHERE holder = $1`;

export const ROLES_PRESENT = `SELECT role FROM lt_roles WHERE role = ANY($1::text[])`;
