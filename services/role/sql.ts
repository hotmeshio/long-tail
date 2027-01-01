// ─── Escalation chain queries ───────────────────────────────────────────────

export const GET_ESCALATION_TARGETS = `
  SELECT target_role
  FROM lt_config_role_escalations
  WHERE source_role = $1
  ORDER BY target_role`;

export const GET_ALL_ESCALATION_CHAINS = `
  SELECT source_role, target_role
  FROM lt_config_role_escalations
  ORDER BY source_role, target_role`;

export const INSERT_ESCALATION_CHAIN = `
  INSERT INTO lt_config_role_escalations (source_role, target_role)
  VALUES ($1, $2)
  ON CONFLICT DO NOTHING`;

/**
 * Add an escalation chain in ONE atomic statement: ensure both role FK targets
 * exist, then insert the source→target link. Postgres checks the chain's FK to
 * lt_roles at statement end (after the sibling ensure CTEs run), so brand-new
 * roles are valid targets. Replaces the former ensure+ensure+insert three-call
 * saga, which had no transaction guarding the writes together.
 */
export const ADD_ESCALATION_CHAIN = `
  WITH ensured_source AS (
    INSERT INTO lt_roles (role) VALUES ($1) ON CONFLICT DO NOTHING
  ), ensured_target AS (
    INSERT INTO lt_roles (role) VALUES ($2) ON CONFLICT DO NOTHING
  )
  INSERT INTO lt_config_role_escalations (source_role, target_role)
  VALUES ($1, $2)
  ON CONFLICT DO NOTHING`;

export const DELETE_ESCALATION_CHAIN = `
  DELETE FROM lt_config_role_escalations
  WHERE source_role = $1 AND target_role = $2`;

export const DELETE_ESCALATION_CHAINS_BY_SOURCE = `
  DELETE FROM lt_config_role_escalations
  WHERE source_role = $1`;

export const CHECK_ESCALATION_CHAIN_EXISTS = `
  SELECT 1
  FROM lt_config_role_escalations
  WHERE source_role = $1 AND target_role = $2`;

// ─── Role CRUD ──────────────────────────────────────────────────────────────

export const ENSURE_ROLE_EXISTS = `
  INSERT INTO lt_roles (role) VALUES ($1)
  ON CONFLICT DO NOTHING`;

export const LIST_ROLES = `
  SELECT role FROM lt_roles ORDER BY role`;

/**
 * Roles carrying real configuration (a title or a form schema). Bare FK rows
 * and membership-only roles are excluded — the startup orphan report uses
 * this so auto-ensured rows never read as drift.
 */
export const LIST_CONFIGURED_ROLES = `
  SELECT role FROM lt_roles
  WHERE title IS NOT NULL OR form_schema IS NOT NULL
  ORDER BY role`;

/** One role's full metadata row (plus upstream inputs) for startup diffing. */
export const GET_ROLE_ROW = `
  SELECT
    r.role, r.title, r.description, r.form_schema, r.metadata_schema,
    r.properties, r.ops_visible, r.ops_home_default, r.parent_role,
    r.sla_minutes, r.target_per_hour, r.worker_count,
    r.priority_threshold_minutes, r.priority_facet,
    r.entity_facet, r.entity_state_source,
    r.list_schema, r.default_pins, r.portals, r.enforce_schema,
    r.current_schema_version, r.current_list_schema_version,
    COALESCE((SELECT array_agg(u.upstream_role ORDER BY u.upstream_role)
              FROM lt_role_upstreams u WHERE u.role = r.role), '{}') AS upstream_roles
  FROM lt_roles r
  WHERE r.role = $1`;

export const DELETE_ROLE = `
  DELETE FROM lt_roles WHERE role = $1`;

/**
 * PATCH semantics in ONE atomic statement: each column has a boolean
 * "provided" sentinel — when false the column keeps its current value, when
 * true the paired value is written (null clears; properties resets to '{}').
 * This is what lets the dashboard's per-tab saves and single-field MCP calls
 * coexist on the same row without read-modify-write.
 *
 * Schema versioning rides in the same statement: when a provided form_schema
 * or metadata_schema actually differs from the stored value (IS DISTINCT FROM,
 * evaluated against the pre-update row), current_schema_version advances and
 * the post-update schema pair is snapshotted into lt_role_schemas. A no-change
 * save leaves the version alone and the snapshot INSERT conflicts away.
 * $26 = optional change summary recorded on the snapshot.
 *
 * Upstream inputs ($27 = provided sentinel, $28 = replacement set) sync in the
 * same statement with replace semantics. The two CTEs deliberately avoid
 * touching the same row: the DELETE only removes rows leaving the set, and the
 * INSERT's ON CONFLICT DO NOTHING skips rows that stay (delete+insert of the
 * SAME key in one statement would silently drop it — CTEs share a snapshot).
 *
 * The list_schema ($29 = provided sentinel, $30 = value) versions INDEPENDENTLY
 * of the form/metadata pair: its own current_list_schema_version and its own
 * snapshot table (lt_role_list_schemas), so a list-view edit never advances the
 * resolve form's version. It shares $26 as the change summary.
 *
 * default_pins ($31 = provided sentinel, $32 = value) is unversioned config:
 * the pinned-view seeds a role hands its members.
 *
 * enforce_schema ($33 = provided sentinel, $34 = value) is unversioned config:
 * the server-side resolver-validation opt-in. The service layer invalidates
 * the enforcement cache after this statement commits.
 *
 * ops_home_default ($35 = provided sentinel, $36 = value) is single-holder:
 * setting it true clears the flag on every other role in the same statement
 * (the home_clear CTE touches only OTHER rows, so the two UPDATEs never meet).
 *
 * entity_facet ($37 = provided sentinel, $38 = value) is unversioned config:
 * the metadata key naming the entity that moves through this role (powers the
 * analytics surfaces — entity counts, per-entity dwell, timelines).
 *
 * entity_state_source ($39 = provided sentinel, $40 = value) is unversioned
 * config: 'role' | 'subtype' — how this role names its contribution to the
 * entity's state space (the station itself, or its subtypes).
 *
 * portals ($41 = provided sentinel, $42 = value) is unversioned config: the
 * role's named portal views, each a matrix of pin cells rendered as one page.
 */
export const UPDATE_ROLE_METADATA = `
  WITH home_clear AS (
    UPDATE lt_roles SET ops_home_default = false
    WHERE $35::boolean AND COALESCE($36::boolean, false) AND role <> $1 AND ops_home_default
  ), updated AS (
    UPDATE lt_roles SET
      title           = CASE WHEN $2::boolean  THEN $3                                ELSE title           END,
      description     = CASE WHEN $4::boolean  THEN $5                                ELSE description     END,
      form_schema     = CASE WHEN $6::boolean  THEN $7::jsonb                         ELSE form_schema     END,
      metadata_schema = CASE WHEN $8::boolean  THEN $9::jsonb                         ELSE metadata_schema END,
      properties      = CASE WHEN $10::boolean THEN COALESCE($11::jsonb, '{}'::jsonb) ELSE properties      END,
      ops_visible     = CASE WHEN $12::boolean THEN $13::boolean                      ELSE ops_visible     END,
      parent_role     = CASE WHEN $14::boolean THEN $15                               ELSE parent_role     END,
      sla_minutes     = CASE WHEN $16::boolean THEN $17::numeric                      ELSE sla_minutes     END,
      target_per_hour = CASE WHEN $18::boolean THEN $19::numeric                      ELSE target_per_hour END,
      worker_count    = CASE WHEN $20::boolean THEN $21::int                          ELSE worker_count    END,
      priority_threshold_minutes
                      = CASE WHEN $22::boolean THEN $23::numeric                      ELSE priority_threshold_minutes END,
      priority_facet  = CASE WHEN $24::boolean THEN $25                               ELSE priority_facet  END,
      entity_facet    = CASE WHEN $37::boolean THEN $38                               ELSE entity_facet    END,
      entity_state_source
                      = CASE WHEN $39::boolean THEN COALESCE($40, 'role')             ELSE entity_state_source END,
      list_schema     = CASE WHEN $29::boolean THEN $30::jsonb                        ELSE list_schema     END,
      default_pins    = CASE WHEN $31::boolean THEN $32::jsonb                        ELSE default_pins    END,
      portals         = CASE WHEN $41::boolean THEN $42::jsonb                        ELSE portals         END,
      enforce_schema  = CASE WHEN $33::boolean THEN COALESCE($34::boolean, false)     ELSE enforce_schema  END,
      ops_home_default = CASE WHEN $35::boolean THEN COALESCE($36::boolean, false)    ELSE ops_home_default END,
      current_schema_version = CASE
        WHEN ($6::boolean AND $7::jsonb IS DISTINCT FROM form_schema)
          OR ($8::boolean AND $9::jsonb IS DISTINCT FROM metadata_schema)
        THEN COALESCE(current_schema_version, 0) + 1
        ELSE current_schema_version END,
      current_list_schema_version = CASE
        WHEN $29::boolean AND $30::jsonb IS DISTINCT FROM list_schema
        THEN COALESCE(current_list_schema_version, 0) + 1
        ELSE current_list_schema_version END
    WHERE role = $1
    RETURNING
      role, title, description, form_schema, metadata_schema, properties,
      ops_visible, ops_home_default, parent_role, sla_minutes, target_per_hour, worker_count,
      priority_threshold_minutes, priority_facet, entity_facet, entity_state_source,
      current_schema_version, list_schema, current_list_schema_version,
      default_pins, portals, enforce_schema
  ), snapshot AS (
    INSERT INTO lt_role_schemas (role, version, form_schema, metadata_schema, change_summary)
    SELECT role, current_schema_version, form_schema, metadata_schema, $26
    FROM updated
    WHERE ($6::boolean OR $8::boolean) AND current_schema_version IS NOT NULL
    ON CONFLICT (role, version) DO NOTHING
  ), list_snapshot AS (
    INSERT INTO lt_role_list_schemas (role, version, list_schema, change_summary)
    SELECT role, current_list_schema_version, list_schema, $26
    FROM updated
    WHERE $29::boolean AND current_list_schema_version IS NOT NULL
    ON CONFLICT (role, version) DO NOTHING
  ), upstream_prune AS (
    DELETE FROM lt_role_upstreams
    WHERE $27::boolean AND role = $1 AND upstream_role <> ALL($28::text[])
  ), upstream_add AS (
    INSERT INTO lt_role_upstreams (role, upstream_role)
    SELECT $1, u FROM unnest($28::text[]) AS u
    WHERE $27::boolean
    ON CONFLICT DO NOTHING
  )
  SELECT * FROM updated`;

export const GET_ROLE_FORM_SCHEMA = `
  SELECT form_schema FROM lt_roles WHERE role = $1`;

/**
 * The set of roles with server-side resolver validation turned on. Small and
 * slow-changing — the enforcement cache holds it under a short TTL so the
 * resolve hot path costs zero SQL when no role (or no involved role) enforces.
 */
export const LIST_ENFORCING_ROLES = `
  SELECT role FROM lt_roles WHERE enforce_schema`;

/** Roles that declare locked facets, with the declared list. */
export const LIST_LOCKED_FACETS = `
  SELECT role, properties->'locked_facets' AS locked_facets
  FROM lt_roles
  WHERE jsonb_typeof(properties->'locked_facets') = 'array'`;

export const GET_ROLE_METADATA_SCHEMA = `
  SELECT metadata_schema FROM lt_roles WHERE role = $1`;

export const GET_ROLE_PROPERTIES = `
  SELECT properties FROM lt_roles WHERE role = $1`;

export const GET_ROLE_TITLE = `
  SELECT title FROM lt_roles WHERE role = $1`;

export const GET_ROLE_UPSTREAMS = `
  SELECT upstream_role FROM lt_role_upstreams WHERE role = $1 ORDER BY upstream_role`;

// ─── Versioned role schemas ─────────────────────────────────────────────────

export const LIST_ROLE_SCHEMA_VERSIONS = `
  SELECT
    s.version,
    s.form_schema IS NOT NULL     AS has_form_schema,
    s.metadata_schema IS NOT NULL AS has_metadata_schema,
    s.change_summary,
    s.created_at,
    s.version = r.current_schema_version AS is_current
  FROM lt_role_schemas s
  JOIN lt_roles r ON r.role = s.role
  WHERE s.role = $1
  ORDER BY s.version DESC`;

export const GET_ROLE_SCHEMA_VERSION = `
  SELECT s.role, s.version, s.form_schema, s.metadata_schema,
         s.change_summary, s.created_at, r.current_schema_version AS latest_version
  FROM lt_role_schemas s
  JOIN lt_roles r ON r.role = s.role
  WHERE s.role = $1 AND s.version = $2`;

/**
 * Latest schema resolves from the live lt_roles columns (a role that has never
 * versioned its schema still answers, with version NULL).
 */
export const GET_ROLE_SCHEMA_CURRENT = `
  SELECT r.role, r.current_schema_version AS version, r.form_schema,
         r.metadata_schema, s.change_summary, s.created_at,
         r.current_schema_version AS latest_version
  FROM lt_roles r
  LEFT JOIN lt_role_schemas s
    ON s.role = r.role AND s.version = r.current_schema_version
  WHERE r.role = $1`;

// ─── Versioned role LIST schemas (independent version lineage) ──────────────

export const LIST_ROLE_LIST_SCHEMA_VERSIONS = `
  SELECT
    s.version,
    s.list_schema IS NOT NULL AS has_list_schema,
    s.change_summary,
    s.created_at,
    s.version = r.current_list_schema_version AS is_current
  FROM lt_role_list_schemas s
  JOIN lt_roles r ON r.role = s.role
  WHERE s.role = $1
  ORDER BY s.version DESC`;

export const GET_ROLE_LIST_SCHEMA_VERSION = `
  SELECT s.role, s.version, s.list_schema,
         s.change_summary, s.created_at, r.current_list_schema_version AS latest_version
  FROM lt_role_list_schemas s
  JOIN lt_roles r ON r.role = s.role
  WHERE s.role = $1 AND s.version = $2`;

/**
 * Latest list schema resolves from the live lt_roles column (a role that has
 * never versioned its list schema still answers, with version NULL).
 */
export const GET_ROLE_LIST_SCHEMA_CURRENT = `
  SELECT r.role, r.current_list_schema_version AS version, r.list_schema,
         s.change_summary, s.created_at,
         r.current_list_schema_version AS latest_version
  FROM lt_roles r
  LEFT JOIN lt_role_list_schemas s
    ON s.role = r.role AND s.version = r.current_list_schema_version
  WHERE r.role = $1`;

// ─── Role detail aggregation ────────────────────────────────────────────────

export const LIST_ROLES_WITH_DETAILS = `
  WITH
  user_counts AS (
    SELECT role, COUNT(DISTINCT user_id)::int AS cnt
    FROM lt_user_roles
    GROUP BY role
  ),
  chain_counts AS (
    SELECT role, COUNT(*)::int AS cnt
    FROM (
      SELECT source_role AS role FROM lt_config_role_escalations
      UNION ALL
      SELECT target_role AS role FROM lt_config_role_escalations
    ) c
    GROUP BY role
  ),
  workflow_counts AS (
    SELECT role, COUNT(*)::int AS cnt
    FROM lt_config_roles
    GROUP BY role
  ),
  upstreams AS (
    SELECT role, array_agg(upstream_role ORDER BY upstream_role) AS ups
    FROM lt_role_upstreams
    GROUP BY role
  )
  SELECT
    r.role,
    r.title,
    r.description,
    r.form_schema,
    r.metadata_schema,
    r.properties,
    r.ops_visible,
    r.ops_home_default,
    r.parent_role,
    r.sla_minutes,
    r.target_per_hour,
    r.worker_count,
    r.priority_threshold_minutes,
    r.priority_facet,
    r.entity_facet,
    r.entity_state_source,
    r.current_schema_version,
    r.list_schema,
    r.current_list_schema_version,
    r.default_pins,
    r.portals,
    r.enforce_schema,
    COALESCE(up.ups, '{}') AS upstream_roles,
    COALESCE(uc.cnt, 0) AS user_count,
    COALESCE(cc.cnt, 0) AS chain_count,
    COALESCE(wc.cnt, 0) AS workflow_count
  FROM lt_roles r
  LEFT JOIN user_counts uc ON uc.role = r.role
  LEFT JOIN chain_counts cc ON cc.role = r.role
  LEFT JOIN workflow_counts wc ON wc.role = r.role
  LEFT JOIN upstreams up ON up.role = r.role
  ORDER BY r.role`;

// ─── Reference checks (used before role deletion) ──────────────────────────

export const COUNT_USER_ROLE_REFS = `
  SELECT COUNT(*)::int AS cnt FROM lt_user_roles WHERE role = $1`;

export const COUNT_CHAIN_REFS = `
  SELECT COUNT(*)::int AS cnt
  FROM lt_config_role_escalations
  WHERE source_role = $1 OR target_role = $1`;

export const COUNT_WORKFLOW_REFS = `
  SELECT COUNT(*)::int AS cnt FROM lt_config_roles WHERE role = $1`;

export const COUNT_ACTIVE_ESCALATION_REFS = `
  SELECT COUNT(*)::int AS cnt
  FROM lt_escalations
  WHERE role = $1 AND status IN ('pending', 'claimed')`;
