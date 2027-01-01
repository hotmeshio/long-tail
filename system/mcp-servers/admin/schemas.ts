/**
 * Zod schemas for the admin MCP server tools.
 *
 * Each schema mirrors the exact parameter shape of the corresponding
 * REST API route handler. When a route accepts `req.query.status`,
 * the schema has `status: z.string().optional()`. When a route
 * reads `req.body.roles`, the schema has `roles: z.array(...)`.
 *
 * Schemas are extracted here (rather than inline) to avoid TS2589
 * deep-instantiation errors in the registerTool() generic.
 */
import { z } from 'zod';

import { FACET_KEY } from '../../../services/escalation/facet-sql';

// ── tasks (routes/tasks.ts) ─────────────────────────────────────────────────

export const findTasksSchema = z.object({
  status: z.string().optional().describe('Filter: pending, completed, etc.'),
  workflow_type: z.string().optional().describe('Filter by workflow type name'),
  workflow_id: z.string().optional().describe('Filter by workflow execution ID'),
  origin_id: z.string().optional().describe('Filter by origin/process ID'),
  limit: z.number().int().min(1).max(100).optional().default(5),
  offset: z.number().int().min(0).optional().default(0),
});

export const getProcessDetailSchema = z.object({
  origin_id: z.string().describe('The origin ID (process ID) to look up'),
});

// ── escalations (routes/escalations/) ───────────────────────────────────────

export const findEscalationsSchema = z.object({
  status: z.enum(['pending', 'resolved', 'cancelled', 'expired']).optional().describe('Filter by status'),
  role: z.string().optional().describe('Filter by target role'),
  type: z.string().optional().describe('Filter by escalation type'),
  subtype: z.string().optional().describe('Filter by escalation subtype'),
  assigned_to: z.string().optional().describe('Filter by assigned user UUID (active claim holder)'),
  search: z.string().optional().describe('Exact-match lookup by correlation id — the escalation id, its workflow id, or origin id (order/ticket). Index-served, server-side over the full result set. To match a value INSIDE metadata (e.g. an order id), use `facets` instead.'),
  priority: z.number().int().min(1).max(4).optional().describe('Filter by priority (1=critical, 4=low)'),
  sort_by: z.enum(['created_at', 'priority', 'updated_at']).optional().describe('Sort column (default: priority asc, then created_at asc)'),
  order: z.enum(['asc', 'desc']).optional().describe('Sort direction for sort_by'),
  limit: z.number().int().min(1).max(100).optional().default(5),
  offset: z.number().int().min(0).optional().default(0),
  // Faceted metadata query (role-scoped in SQL). A "facet" is a key/value INSIDE the
  // row's metadata JSONB, matched by containment (metadata @>), GIN-served.
  roles: z.array(z.string()).optional().describe('Restrict to these roles (role = ANY); narrows within scope, never widens past it'),
  facets: z.record(z.any()).optional().describe('Required metadata facets — metadata @> facets (AND). e.g. { filament: "pla" } means metadata.filament == "pla"'),
  block: z.array(z.record(z.any())).optional().describe('Exclude rows whose metadata contains ANY of these facet sets: NOT (metadata @> ANY(block))'),
  range: z.array(z.object({
    facet: z.string(),
    op: z.enum(['<', '<=', '>', '>=', '=']),
    value: z.number(),
  })).optional().describe('Numeric ranges over a metadata facet, e.g. { facet: "confidence", op: "<=", value: 0.7 }'),
  exists: z.array(z.string()).optional().describe('Metadata keys that must be present: metadata ? key'),
  available: z.boolean().optional().describe('true = only unclaimed/expired; false = only held now'),
  orderBy: z.array(z.object({
    field: z.string(),
    direction: z.enum(['asc', 'desc']).optional(),
    numeric: z.boolean().optional(),
  })).optional().describe('Sort by a column or a metadata path written "metadata.<key>" (set numeric for numeric sort)'),
});

export const getEscalationSchema = z.object({
  id: z.string().describe('Escalation UUID'),
});

export const getEscalationsByWorkflowSchema = z.object({
  workflow_id: z.string().describe('HotMesh workflow ID to list escalations for'),
});

export const getEscalationStatsSchema = z.object({
  period: z.string().optional().describe('Time period: 1h, 24h, 7d, 30d'),
});

export const claimEscalationSchema = z.object({
  id: z.string().describe('Escalation UUID'),
  duration_minutes: z.number().int().optional().default(30)
    .describe('Lock duration in minutes'),
  metadata: z.record(z.any()).optional()
    .describe('Facets merged into the row in the same write'),
});

export const releaseEscalationSchema = z.object({
  id: z.string().describe('Escalation UUID to release back to the pool'),
  reading: z.object({
    payload: z.record(z.any()).optional().describe('The resolution the releaser would propose'),
    evidence: z.any().optional().describe('What the proposal rests on, e.g. cited passages'),
    note: z.string().optional().describe('Why the row is handed back'),
  }).strict().optional()
    .describe('What the releaser read, kept on the row as metadata.reading. A later resolve by id stamps reading_outcome: agreed or overridden.'),
});

export const resolveEscalationSchema = z.object({
  id: z.string().describe('Escalation UUID to resolve'),
  resolverPayload: z.record(z.any()).describe('Resolution payload (matches the escalation form/resolver schema)'),
  metadata: z.record(z.any()).optional()
    .describe('Facets merged into the row in the same write'),
});

export const resolveBySignalKeySchema = z.object({
  signalKey: z.string().describe('Deterministic signal_key of an efficient escalation'),
  resolverPayload: z.record(z.any()).describe('Resolution payload'),
  metadata: z.record(z.any()).optional()
    .describe('Facets merged into the row in the same write'),
});

const adminReciprocalSchema = z.object({
  id: z.string().optional(),
  signalKey: z.string().optional(),
  key: z.string().optional(),
  value: z.string().optional(),
  payload: z.record(z.any()).optional(),
}).describe('A second accumulator row written in the same statement, both or neither. Exactly one of id, signalKey, or key/value.');

export const accumulateItemSchema = z.object({
  id: z.string().describe('Accumulator escalation UUID (the container)'),
  itemKey: z.string().describe('The key this item is held under'),
  payload: z.record(z.any()).optional().describe('Optional item payload, delivered inside $accumulated'),
  metadata: z.record(z.any()).optional().describe('Merge patch for the container metadata, same statement'),
  reciprocal: adminReciprocalSchema.optional(),
  initiatedBy: z.string().optional().describe('lt_users.id of the person the add is for; recorded as the entry actor (attribution only)'),
});

export const removeItemSchema = z.object({
  id: z.string().describe('Accumulator escalation UUID'),
  itemKey: z.string().describe('The held item key to remove'),
  reciprocal: adminReciprocalSchema.omit({ payload: true }).optional(),
  initiatedBy: z.string().optional().describe('lt_users.id of the person the removal is for; recorded as the entry actor (attribution only)'),
});

export const getEscalationItemsSchema = z.object({
  id: z.string().optional().describe('Accumulator or batch escalation UUID'),
  signalKey: z.string().optional().describe('The row signal_key, when the caller knows the home signal id rather than the row id'),
});

export const escalateEscalationSchema = z.object({
  id: z.string().describe('Escalation UUID'),
  targetRole: z.string().describe('Role to route the escalation to'),
});

export const cancelEscalationSchema = z.object({
  id: z.string().describe('Escalation UUID to cancel'),
});

export const bulkCancelSchema = z.object({
  ids: z.array(z.string()).min(1).describe('Escalation UUIDs to cancel'),
});

export const releaseExpiredClaimsSchema = z.object({});

export const bulkTriageSchema = z.object({
  ids: z.array(z.string()).min(1).describe('Escalation UUIDs to triage'),
  hint: z.string().optional().describe('Remediation hint for the triage agent'),
});

// ── workflow config (routes/workflows/config.ts) ────────────────────────────

export const listWorkflowConfigsSchema = z.object({});

export const getWorkflowConfigSchema = z.object({
  workflow_type: z.string().describe('Registered workflow type name'),
});

export const upsertWorkflowConfigSchema = z.object({
  workflow_type: z.string().describe('Workflow function name'),
  invocable: z.boolean().optional().default(false),
  certified: z.boolean().optional()
    .describe('Explicit HITL certification (interceptor treatment). Omitted → derived from roles/consumes presence.'),
  task_queue: z.string().nullable().optional().default(null),
  default_role: z.string().optional().default('reviewer'),
  description: z.string().nullable().optional().default(null),
  execute_as: z.string().nullable().optional().default(null)
    .describe('Bot external_id to run as'),
  roles: z.array(z.string()).optional().default([]),
  invocation_roles: z.array(z.string()).optional().default([]),
  consumes: z.array(z.string()).optional().default([]),
  tool_tags: z.array(z.string()).optional().default([]),
  envelope_schema: z.record(z.any()).nullable().optional().default(null),
  resolver_schema: z.record(z.any()).nullable().optional()
    .describe('DEPRECATED: the escalation form is a versioned schema owned by the target role. Legacy fallback only.')
    .default(null),
  cron_schedule: z.string().nullable().optional().default(null),
  input_schema: z.record(z.any()).nullable().optional().default(null)
    .describe('x-lt-* JSON Schema for the invoke form; invoke validates data against it'),
  input_lookups: z.array(z.object({
    domain: z.string(),
    key: z.string(),
    version: z.union([z.number().int().min(1), z.literal('current')]).optional()
      .describe("An edition to pin, or 'current' (or absent) to follow the newest"),
    as: z.string().optional(),
  })).nullable().optional().default(null)
    .describe('Knowledge refs the invoke form reads as lookup.<as ?? key>'),
  icon: z.string().nullable().optional().default(null)
    .describe('Curated icon name (WORKFLOW_ICONS); unknown names are refused'),
  read_safe: z.boolean().optional().default(false)
    .describe('Side-effect-free; eligible for invoke_workflow_read_safe'),
});

export const deleteWorkflowConfigSchema = z.object({
  workflow_type: z.string().describe('Workflow type to unregister (deletes the registration row)'),
});

// ── workflows (routes/workflows/invocation.ts + discovery.ts) ───────────────

export const listDiscoveredWorkflowsSchema = z.object({
  include_system: z.boolean().optional().default(false),
});

export const invokeWorkflowSchema = z.object({
  workflow_type: z.string().describe('Registered workflow type name'),
  data: z.record(z.any()).describe('Business data for envelope.data'),
  metadata: z.record(z.any()).optional().describe('Control flow metadata'),
  execute_as: z.string().optional().describe('Bot external_id override (admin only)'),
  options: z.record(z.any()).optional().describe(
    'HotMesh WorkflowOptions passthrough (same surface as the HTTP invoke route). ' +
    'workflowId sets a deterministic id — use the deployment\'s id convention (see ' +
    'get_domain_context) so idempotence guards hold. entity/expire/search are safe. ' +
    'taskQueue and namespace reroute execution — set them only when you know why.',
  ),
});

export const getWorkflowStatusSchema = z.object({
  workflow_id: z.string().describe('HotMesh workflow ID'),
  app_id: z.string().optional().describe('HotMesh namespace for resolution (default: durable). Set this to read a child/workflow running in another app.'),
});

export const terminateWorkflowSchema = z.object({
  workflow_id: z.string().describe('HotMesh workflow ID to terminate'),
});

export const getDomainContextSchema = z.object({
  topic: z.enum(['term', 'entity', 'role', 'workflow', 'facet', 'action', 'rule', 'runbook']).optional()
    .describe('Which slice of the dictionary to return; omit for the overview + index. `term` looks a word up across every kind.'),
  name: z.string().optional()
    .describe('Narrow to one entry — matches the term or any alias (case-insensitive), a live role name, a workflow type, or a runbook name.'),
});

// ── mcp servers (routes/mcp.ts) ─────────────────────────────────────────────

export const listMcpServersSchema = z.object({
  status: z.string().optional().describe('Filter: registered, connected, error, disconnected'),
  tags: z.string().optional().describe('Comma-separated tag filter'),
  search: z.string().optional().describe('Search name, description, or tool names'),
  limit: z.number().int().min(1).max(100).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

export const updateMcpServerSchema = z.object({
  id: z.string().describe('Server UUID'),
  name: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  auto_connect: z.boolean().optional(),
});

export const connectMcpServerSchema = z.object({
  id: z.string().describe('Server UUID to connect'),
});

export const disconnectMcpServerSchema = z.object({
  id: z.string().describe('Server UUID to disconnect'),
});

// ── yaml workflows (routes/yaml-workflows/) ─────────────────────────────────

export const listYamlWorkflowsSchema = z.object({
  status: z.string().optional().describe('Filter: draft, deployed, active, archived'),
  app_id: z.string().optional().describe('Filter by namespace'),
  search: z.string().optional().describe('Search name, topic, description'),
  source_workflow_id: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

export const getYamlWorkflowSchema = z.object({
  id: z.string().describe('YAML workflow UUID'),
});

export const createYamlWorkflowSchema = z.object({
  workflow_id: z.string().describe('Source execution workflow ID'),
  task_queue: z.string().describe('Task queue of the source execution'),
  workflow_name: z.string().describe('Source workflow type name'),
  name: z.string().describe('Name for the new compiled workflow'),
  description: z.string().optional(),
  app_id: z.string().optional().describe('Namespace (auto-generated if omitted)'),
  tags: z.array(z.string()).optional().describe('Discovery tags'),
  compilation_feedback: z.string().optional().describe('Extra instructions for the compiler'),
});

export const deployYamlWorkflowSchema = z.object({
  id: z.string().describe('YAML workflow UUID to deploy'),
});

export const invokeYamlWorkflowSchema = z.object({
  id: z.string().describe('YAML workflow UUID'),
  data: z.record(z.any()).optional().default({}).describe('Input matching the workflow input_schema'),
  sync: z.boolean().optional().default(false).describe('Wait for result'),
  timeout: z.number().int().optional().describe('Timeout in ms for sync mode'),
});

// ── users (routes/users.ts) ─────────────────────────────────────────────────

export const listUsersSchema = z.object({
  role: z.string().optional().describe('Filter by role name'),
  status: z.string().optional().describe('Filter: active, inactive, suspended'),
  limit: z.number().int().min(1).max(100).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

// Work-surface scope for a `member` grant. read governs search breadth, write
// governs claim/ack/delete breadth; admin/superadmin ignore scope (act on all).
// The write ⊆ read constraint (write_scope='all' requires read_scope='all') is
// validated in the handler so these stay plain object shapes for the tool registry.
const scopeFields = {
  read_scope: z.enum(['self', 'all']).optional()
    .describe("Member search breadth: 'self' (own items) or 'all' (whole queue). Default all"),
  write_scope: z.enum(['none', 'self', 'all']).optional()
    .describe("Member claim/ack/delete breadth: 'none', 'self' (own items), or 'all'. Default all"),
};

export const createUserSchema = z.object({
  external_id: z.string().describe('Stable user identifier'),
  display_name: z.string().optional(),
  email: z.string().optional(),
  roles: z.array(z.object({
    role: z.string(),
    type: z.enum(['superadmin', 'admin', 'member']),
    ...scopeFields,
  })).optional().default([]).describe('Roles to assign on creation (each with optional work-surface scope)'),
});

export const addUserRoleSchema = z.object({
  user_id: z.string().describe('User UUID'),
  role: z.string().describe('Role name'),
  type: z.enum(['superadmin', 'admin', 'member']).describe('Permission level'),
  ...scopeFields,
});

export const removeUserRoleSchema = z.object({
  user_id: z.string().describe('User UUID'),
  role: z.string().describe('Role to remove'),
});

export const patchUserPropertiesSchema = z.object({
  user_id: z.string().describe('User UUID'),
  set: z.record(z.any()).optional().describe('Properties to set — typed JSON values'),
  remove: z.array(z.string()).optional().describe('Property keys to delete'),
  rename: z.record(z.string()).optional().describe('{ oldKey: newKey } renames — values preserved'),
});

// ── roles (routes/roles.ts) ─────────────────────────────────────────────────

export const listRolesSchema = z.object({});

export const createRoleSchema = z.object({
  role: z.string().describe('Lowercase alphanumeric role name (a-z, 0-9, hyphens, underscores)'),
});

export const addEscalationChainSchema = z.object({
  source_role: z.string().describe('Originating role'),
  target_role: z.string().describe('Destination role for escalation'),
});

export const updateRoleSchema = z.object({
  role: z.string().describe('Role key to update'),
  title: z.string().nullable().optional().describe('Display name shown on role cards and station views'),
  description: z.string().nullable().optional().describe('Short description of this role\'s purpose'),
  form_schema: z.record(z.any()).nullable().optional().describe('JSON Schema for the escalation resolve form (the JIT UI). Versioned per role; fields may carry x-lt-bind to map to the payload. Takes precedence over the deprecated workflow-level resolver_schema.'),
  metadata_schema: z.record(z.any()).nullable().optional().describe('JSON Schema declaring the expected shape of lt_escalations.metadata for this role. Drives creation-time validation and faceted-query key autocomplete.'),
  properties: z.record(z.any()).nullable().optional().describe('Free user-owned bag (icon, color, tags, etc.). No reserved keys — use the typed columns below for operational values.'),
  ops_visible: z.boolean().optional().describe('When true, role appears as a station on the /operations view'),
  ops_home_default: z.boolean().optional().describe('Make this role\'s sequence the home Pace Board\'s default segment. Single-holder — setting it true clears the flag on every other role.'),
  parent_role: z.string().nullable().optional().describe('Parent role in the process dependency graph (nullable; roots have no parent)'),
  sla_minutes: z.number().nullable().optional().describe('Target resolution time in minutes. One of the capacity settings: target_per_hour = worker_count / (sla_minutes / 60)'),
  target_per_hour: z.number().nullable().optional().describe('Intended throughput (items resolved per hour). Drives the station pace baseline on the Operations view.'),
  worker_count: z.number().nullable().optional().describe('Capacity at this station (staff or machine count). One of the capacity settings.'),
  priority_threshold_minutes: z.number().min(0).nullable().optional().describe('Max age in minutes before a pending unclaimed escalation counts toward the Pace Board priority count. Falls back to sla_minutes when null.'),
  priority_facet: z.string().regex(FACET_KEY).nullable().optional().describe('lt_escalations.metadata key holding the age origin for the priority count as an ISO 8601 UTC timestamp (e.g. authorized_at). Falls back to created_at when null. When set, items missing the key or holding an unparseable value are not counted.'),
  entity_facet: z.string().regex(FACET_KEY).nullable().optional().describe('lt_escalations.metadata key identifying the ENTITY that moves through this role (e.g. serialNumber, orderId). Powers the analytics surfaces: distinct-entity counts, per-entity dwell, entity timelines. Roles sharing an entity_facet form that entity\'s system. Null = no entity notion.'),
  entity_state_source: z.enum(['role', 'subtype']).nullable().optional().describe("How this role names its states for the entity: 'role' (the station itself is the state, default) or 'subtype' (the role's subtypes are its states, e.g. a fleet role parking ready/printing). Null resets to 'role'."),
  enforce_schema: z.boolean().optional().describe('When true, every resolve surface validates the submitted resolverPayload against the escalation\'s form schema (the same pass the dashboard runs) and rejects violations with a structured schema_validation error before any state changes.'),
  upstream_roles: z.array(z.string()).nullable().optional().describe('Replace the set of roles this station draws input from across other sequences (parent_role stays the single prior step in its own sequence). Omitted = preserve; null or [] = clear.'),
  list_schema: z.record(z.any()).nullable().optional().describe('JSON contract (x-lt-* markup) that richly formats this role\'s escalation LIST page. Versioned independently of form_schema; the list always renders the latest version.'),
  default_pins: z.array(z.object({
    label: z.string().describe('Pin label shown in the member\'s Pinned nav section'),
    url: z.string().describe('Dashboard-relative deep link (must start with /)'),
    badge: z.boolean().optional().describe('Render a live count beside the label (escalations-list URLs)'),
  })).nullable().optional().describe('Pinned-view seeds handed to every member of this role. Members promote, hide, or reorder them via their own preferences. Null clears.'),
  portals: z.array(z.object({
    key: z.string().describe('Slug, unique within the role; the portal\'s address segment'),
    label: z.string().describe('Portal name shown in the global menu and the nav'),
    rows: z.array(z.array(z.object({
      label: z.string().describe('Panel title'),
      url: z.string().describe('Dashboard-relative escalations-list deep link (must start with /)'),
      badge: z.boolean().optional(),
    })).min(1).max(6)).min(1).max(4).describe('Rows of pin cells; up to 4 rows of up to 6 cells'),
    counts: z.array(z.object({
      label: z.string().describe('Tile title'),
      url: z.string().describe('Dashboard-relative escalations-list deep link whose total the tile shows'),
      blurb: z.string().optional().describe('One line under the number'),
    })).max(8).optional().describe('Count tiles above the panels'),
  })).min(1).max(12).nullable().optional().describe('The role\'s named portal views, each a matrix of pin cells rendered as one page of live list panels at /portal/:role/:key. Null clears.'),
  change_summary: z.string().optional().describe('Recorded on the schema version snapshot when this update changes form_schema or metadata_schema'),
});

export const getRoleSchemaSchema = z.object({
  role: z.string().describe('Role whose schema to fetch'),
  version: z.number().int().min(1).optional().describe('Version pin — returns that immutable snapshot. Omit for the live (latest) schema.'),
});

export const listRoleSchemaVersionsSchema = z.object({
  role: z.string().describe('Role whose schema version history to list'),
});

// ── personas (routes/personas.ts + routes/users.ts persona sub-routes) ──────

const personaRelationship = z.enum(['write-all', 'write-self', 'read-all', 'write-none'])
  .describe('Membership scope the persona grants on the role: write-all = full worker (claim/resolve), write-self = acts only on own assignments, read-all = observer (sees the pond, cannot act). write-none is a synonym for read-all.');

export const listPersonasSchema = z.object({});

export const getPersonaSchema = z.object({
  key: z.string().describe('Persona key'),
});

export const createPersonaSchema = z.object({
  key: z.string().describe('Stable kebab-case key (a-z, 0-9, hyphens, underscores; letter-first)'),
  title: z.string().optional().describe('Display title, e.g. "Print Manager"'),
  description: z.string().optional().describe('The day-in-the-life, one paragraph'),
});

export const updatePersonaSchema = z.object({
  key: z.string().describe('Persona key to update'),
  title: z.string().nullable().optional().describe('New display title (null clears)'),
  description: z.string().nullable().optional().describe('New description (null clears)'),
});

export const deletePersonaSchema = z.object({
  key: z.string().describe('Persona key to delete. Memberships it sustains are removed or re-homed; direct grants are never touched.'),
});

export const linkPersonaRoleSchema = z.object({
  key: z.string().describe('Persona key'),
  role: z.string().describe('Role to link (created if absent)'),
  relationship: personaRelationship,
});

export const unlinkPersonaRoleSchema = z.object({
  key: z.string().describe('Persona key'),
  role: z.string().describe('Role link to remove'),
});

export const assignPersonaSchema = z.object({
  user_id: z.string().describe('User UUID'),
  key: z.string().describe('Persona key. Idempotent — re-assigning overlays fresh from the persona\'s current role links.'),
});

export const unassignPersonaSchema = z.object({
  user_id: z.string().describe('User UUID'),
  key: z.string().describe('Persona key. Removes only memberships the persona sustains.'),
});

export const getUserPersonasSchema = z.object({
  user_id: z.string().describe('User UUID'),
});

// ── retention (routes/retention.ts) ─────────────────────────────────────────

const RETENTION_TARGETS = ['jobs', 'engine_streams', 'worker_streams', 'escalations'] as const;

export const getRetentionOverviewSchema = z.object({
  app_id: z.string().optional().describe('App schema (default: durable)'),
});

export const reviewRetentionSchema = z.object({
  app_id: z.string().describe('App schema whose tables to review, e.g. durable'),
  targets: z.array(z.object({
    target: z.enum(RETENTION_TARGETS).describe('Table to clean'),
    older_than: z.object({
      amount: z.number().int().positive(),
      unit: z.enum(['hours', 'days', 'weeks', 'months']),
    }).optional().describe('Completed or processed longer ago than this'),
    before: z.string().optional().describe('Or: completed or processed before this ISO 8601 instant'),
    include_dead_lettered: z.boolean().optional().describe('Streams only: include dead letters (default false)'),
  })).min(1).describe('One entry per table'),
});

export const startRetentionSessionSchema = z.object({
  token: z.string().describe('Plan token from review_retention'),
  confirm: z.string().describe('Confirmation phrase from review_retention, typed exactly'),
});

export const getRetentionSessionSchema = z.object({
  id: z.string().describe('Session id'),
});

export const listRetentionSessionsSchema = z.object({
  status: z.enum(['running', 'paused', 'cancelling', 'completed', 'cancelled', 'failed', 'interrupted', 'skipped'])
    .optional().describe('Filter by status'),
  limit: z.number().int().positive().optional().describe('Page size (default 25)'),
  offset: z.number().int().min(0).optional().describe('Rows to skip'),
});

export const controlRetentionSessionSchema = z.object({
  id: z.string().describe('Session id'),
  command: z.enum(['pause', 'resume', 'cancel']).describe('What to do after the current batch'),
});

// ── agents (routes/agents.ts) ───────────────────────────────────────────────

export const listAgentsSchema = z.object({
  status: z.string().optional().describe('Filter by agent status'),
  knowledge_domain: z.string().optional().describe('Filter by knowledge domain'),
  limit: z.number().int().min(1).max(100).optional().default(5),
  offset: z.number().int().min(0).optional().default(0),
});

export const getAgentSchema = z.object({
  id: z.string().describe('Agent ID'),
});

export const createAgentSchema = z.object({
  id: z.string().describe('Unique agent identifier'),
  description: z.string().optional().describe('Agent description'),
  goals: z.array(z.string()).optional().describe('Agent goals'),
  rules: z.array(z.string()).optional().describe('Agent behavioral rules'),
  status: z.string().optional().describe('Initial status'),
  knowledge_domain: z.string().optional().describe('Knowledge domain'),
  schedules: z.array(z.any()).optional().describe('Cron schedules for the agent'),
  subscriptions: z.array(z.any()).optional().describe('Topic subscriptions for the agent'),
});

export const updateAgentSchema = z.object({
  id: z.string().describe('Agent ID to update'),
  description: z.string().optional().describe('Agent description'),
  goals: z.array(z.string()).optional().describe('Agent goals'),
  rules: z.array(z.string()).optional().describe('Agent behavioral rules'),
  status: z.string().optional().describe('Agent status'),
  knowledge_domain: z.string().optional().describe('Knowledge domain'),
});

export const deleteAgentSchema = z.object({
  id: z.string().describe('Agent ID to delete'),
});

// ── agent subscriptions (routes/agents.ts) ──────────────────────────────────

export const listAgentSubscriptionsSchema = z.object({
  agent_id: z.string().describe('Agent ID to list subscriptions for'),
});

export const createAgentSubscriptionSchema = z.object({
  agent_id: z.string().describe('Agent ID to subscribe'),
  topic: z.string().describe('Topic to subscribe to'),
  reaction_type: z.string().describe('Reaction type (e.g. workflow, pipeline, prompt)'),
  workflow_type: z.string().optional().describe('Workflow type to invoke'),
  pipeline_id: z.string().optional().describe('Pipeline ID to invoke'),
  mcp_prompt: z.string().optional().describe('MCP prompt to execute'),
  input_mapping: z.record(z.any()).optional().describe('Input mapping from event payload'),
  filter: z.record(z.any()).optional().describe('Event filter criteria'),
  execute_as: z.string().optional().describe('Bot external_id to execute as'),
});

export const deleteAgentSubscriptionSchema = z.object({
  id: z.string().describe('Subscription ID to delete'),
});

// ── bot accounts (routes/bot-accounts.ts) ───────────────────────────────────

export const listBotsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

export const getBotSchema = z.object({
  id: z.string().describe('Bot UUID'),
});

export const createBotSchema = z.object({
  name: z.string().describe('Unique bot name (slug)'),
  description: z.string().optional().describe('Bot description'),
  display_name: z.string().optional().describe('Human-readable display name'),
  roles: z.array(z.object({
    role: z.string(),
    type: z.string(),
  })).optional().describe('Roles to assign on creation'),
});

export const updateBotSchema = z.object({
  id: z.string().describe('Bot UUID'),
  display_name: z.string().optional().describe('Updated display name'),
  description: z.string().optional().describe('Updated description'),
  status: z.string().optional().describe('Bot status'),
});

export const deleteBotSchema = z.object({
  id: z.string().describe('Bot UUID to delete'),
});

export const createBotApiKeySchema = z.object({
  id: z.string().describe('Bot UUID to create key for'),
  name: z.string().describe('Key name/label'),
  scopes: z.array(z.string()).optional().describe('Permission scopes'),
  expires_at: z.string().optional().describe('Expiration timestamp (ISO 8601)'),
});

export const revokeBotKeySchema = z.object({
  key_id: z.string().describe('API key ID to revoke'),
});

// ── control plane (routes/controlplane.ts) ──────────────────────────────────

export const listAppsSchema = z.object({});

export const rollCallSchema = z.object({
  app_id: z.string().optional().default('durable').describe('HotMesh application namespace (default: durable)'),
  delay: z.number().int().optional().describe('Delay in ms before roll call'),
});

export const applyThrottleSchema = z.object({
  appId: z.string().optional().default('durable').describe('HotMesh application namespace (default: durable)'),
  throttle: z.number().int().describe('Throttle value (messages per second)'),
  topic: z.string().optional().describe('Topic to throttle'),
  guid: z.string().optional().describe('Specific GUID to throttle'),
  scope: z.string().optional().describe('Throttle scope'),
});

export const getStreamStatsSchema = z.object({
  app_id: z.string().optional().default('durable').describe('HotMesh application namespace (default: durable)'),
  duration: z.string().optional().describe('Stats duration window'),
  stream: z.string().optional().describe('Specific stream name'),
});

export const listStreamMessagesSchema = z.object({
  namespace: z.string().optional().default('durable').describe('App namespace (default: durable)'),
  source: z.string().describe('Message source'),
  limit: z.number().int().min(1).max(100).optional().default(5),
  offset: z.number().int().min(0).optional().default(0),
  sort_by: z.string().optional().describe('Sort field'),
  order: z.enum(['asc', 'desc']).optional().describe('Sort order'),
  status: z.string().optional().describe('Filter by message status'),
  stream_name: z.string().optional().describe('Filter by stream name'),
  msg_type: z.string().optional().describe('Filter by message type'),
  topic: z.string().optional().describe('Filter by topic'),
  workflow_name: z.string().optional().describe('Filter by workflow name'),
  jid: z.string().optional().describe('Filter by job ID'),
  aid: z.string().optional().describe('Filter by activity ID'),
});

// ── pipelines (routes/pipelines.ts) ─────────────────────────────────────────

export const listPipelineEntitiesSchema = z.object({
  app_id: z.string().optional().default('durable').describe('HotMesh application namespace (default: durable)'),
});

export const listPipelineJobsSchema = z.object({
  app_id: z.string().optional().default('durable').describe('HotMesh application namespace (default: durable)'),
  limit: z.number().int().min(1).max(100).optional().default(5),
  offset: z.number().int().min(0).optional().default(0),
  entity: z.string().optional().describe('Filter by entity type'),
  search: z.string().optional().describe('Search term'),
  status: z.string().optional().describe('Filter by job status'),
  sort_by: z.string().optional().describe('Sort field'),
  order: z.enum(['asc', 'desc']).optional().describe('Sort order'),
});

export const getJobExecutionSchema = z.object({
  job_id: z.string().describe('Job ID to retrieve'),
  app_id: z.string().optional().default('durable').describe('HotMesh application namespace (default: durable)'),
  select: z.array(z.string()).optional().describe(
    'Dot paths to project the result down to (e.g. ["execution.0.activity", "status"]). ' +
    'Execution histories run to tens of KB — select what you need.',
  ),
});

export const interruptJobSchema = z.object({
  job_id: z.string().describe('Job ID to interrupt'),
  topic: z.string().describe('Topic of the job'),
  app_id: z.string().optional().default('durable').describe('HotMesh application namespace (default: durable)'),
});

// ── topics (routes/topics.ts) ───────────────────────────────────────────────

export const listTopicsSchema = z.object({
  category: z.string().optional().describe('Filter by category'),
  search: z.string().optional().describe('Search term'),
  limit: z.number().int().min(1).max(100).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

export const getTopicSchema = z.object({
  topic: z.string().describe('Topic name'),
});

export const createTopicSchema = z.object({
  topic: z.string().describe('Unique topic name'),
  category: z.string().describe('Topic category'),
  description: z.string().optional().describe('Topic description'),
  payload_schema: z.record(z.any()).optional().describe('JSON Schema for event payloads'),
  example_payload: z.record(z.any()).optional().describe('Example payload'),
  tags: z.array(z.string()).optional().describe('Discovery tags'),
});

export const updateTopicSchema = z.object({
  topic: z.string().describe('Topic name to update'),
  description: z.string().optional().describe('Updated description'),
  category: z.string().optional().describe('Updated category'),
  payload_schema: z.record(z.any()).optional().describe('Updated payload schema'),
  example_payload: z.record(z.any()).optional().describe('Updated example payload'),
  tags: z.array(z.string()).optional().describe('Updated tags'),
});

export const deleteTopicSchema = z.object({
  topic: z.string().describe('Topic name to delete'),
});

// ── escalation metadata/bulk (routes/escalations/) ──────────────────────────

export const findByMetadataSchema = z.object({
  key: z.string().describe('Metadata key to search'),
  value: z.string().describe('Metadata value to match'),
  status: z.string().optional().describe('Filter by escalation status'),
  limit: z.number().int().min(1).max(100).optional().default(5),
  offset: z.number().int().min(0).optional().default(0),
});

export const claimByMetadataSchema = z.object({
  key: z.string().describe('Metadata key to match'),
  value: z.string().describe('Metadata value to match'),
  durationMinutes: z.number().int().optional().describe('Lock duration in minutes'),
  assignee: z.string().optional().describe('Assignee user ID'),
  metadata: z.record(z.any()).optional().describe('Additional metadata to attach'),
});

export const resolveByMetadataSchema = z.object({
  key: z.string().describe('Metadata key to match'),
  value: z.string().describe('Metadata value to match'),
  resolverPayload: z.record(z.any()).describe('Resolution payload'),
  assignee: z.string().optional().describe('Assignee user ID'),
  metadata: z.record(z.any()).optional().describe('Additional metadata to attach'),
});

export const bulkClaimSchema = z.object({
  ids: z.array(z.string()).min(1).describe('Escalation UUIDs to claim'),
  durationMinutes: z.number().int().optional().describe('Lock duration in minutes'),
});

export const bulkAssignSchema = z.object({
  ids: z.array(z.string()).min(1).describe('Escalation UUIDs to assign'),
  targetUserId: z.string().describe('User ID to assign to'),
  durationMinutes: z.number().int().optional().describe('Lock duration in minutes'),
  reassign: z.boolean().optional().describe('Also take over rows under a LIVE claim (admin/superadmin only). Default false: live claims are skipped.'),
});

export const bulkUnassignSchema = z.object({
  ids: z.array(z.string()).min(1).describe('Escalation UUIDs to return to the pool'),
});

export const bulkEscalateSchema = z.object({
  ids: z.array(z.string()).min(1).describe('Escalation UUIDs to escalate'),
  targetRole: z.string().describe('Role to escalate to'),
});

export const updatePrioritySchema = z.object({
  ids: z.array(z.string()).min(1).describe('Escalation UUIDs to update'),
  priority: z.number().int().min(1).max(4).describe('New priority (1=critical, 4=low)'),
});

// ── settings (routes/settings.ts) ───────────────────────────────────────────

export const getSettingsSchema = z.object({});

// ── exports (routes/exports.ts) ─────────────────────────────────────────────

export const listExportJobsSchema = z.object({
  app_id: z.string().optional().default('durable').describe('HotMesh application namespace (default: durable)'),
  limit: z.number().int().min(1).max(100).optional().default(5),
  offset: z.number().int().min(0).optional().default(0),
  entity: z.string().optional().describe('Filter by entity type'),
  search: z.string().optional().describe('Search term'),
  status: z.string().optional().describe('Filter by export status'),
  sort_by: z.string().optional().describe('Sort field'),
  order: z.enum(['asc', 'desc']).optional().describe('Sort order'),
  registered: z.string().optional().describe('Filter by registered status'),
});

export const exportWorkflowStateSchema = z.object({
  workflow_id: z.string().describe('Workflow ID to export'),
  allow: z.array(z.string()).optional().describe('Allowlisted export sections (data|state|status|timeline|transitions) — filters what the engine fetches'),
  block: z.array(z.string()).optional().describe('Blocklisted export sections — filters what the engine fetches'),
  values: z.record(z.any()).optional().describe('Override values'),
  select: z.array(z.string()).optional().describe(
    'Dot paths to project the fetched result down to (e.g. ["data.order.manifest", "status"]). ' +
    'allow/block choose which sections are fetched; select trims what is returned.',
  ),
});

export const exportWorkflowExecutionSchema = z.object({
  workflow_id: z.string().describe('Workflow ID to export'),
  excludeSystem: z.boolean().optional().describe('Exclude system activities'),
  omitResults: z.boolean().optional().describe('Omit activity results'),
  mode: z.string().optional().describe('Export mode'),
  maxDepth: z.number().int().optional().describe('Max traversal depth'),
  select: z.array(z.string()).optional().describe(
    'Dot paths to project the result down to. Event histories run to tens of KB — select what you need.',
  ),
});

export const getExportStatusSchema = z.object({
  workflow_id: z.string().describe('Workflow ID to check export status'),
});

export const getWorkflowEnvelopesSchema = z.object({
  workflow_id: z.string().describe('Workflow ID whose input/output envelopes to fetch'),
});

// ── Diagnostics ───────────────────────────────────────────────────────────────

export const diagnoseJobSchema = z.object({
  workflow_id: z.string().describe('Workflow ID to diagnose'),
  app_id: z.string().optional().default('durable').describe('HotMesh namespace / DB schema (default: durable)'),
  max_events: z.number().int().min(1).optional().default(500).describe('Cap on execution events returned when events are included; most recent are kept (default: 500).'),
  include: z.array(z.enum(['events', 'streams'])).optional().describe('Heavy sections to add to the verdict. "events" adds the execution timeline; "streams" adds raw engine+worker messages. Omit for the compact verdict (status, idle, stream counts, escalation, findings). For full raw message payloads prefer list_stream_messages filtered by jid.'),
  verbosity: z.enum(['summary', 'full']).optional().describe('Shorthand: "summary" (default) = verdict only; "full" = events + streams. Overridden by an explicit include[].'),
});

export const findStalledJobsSchema = z.object({
  app_id: z.string().optional().default('durable').describe('HotMesh namespace / DB schema (default: durable)'),
  idle_minutes: z.number().int().min(1).optional().default(5).describe('Minimum minutes since last status change (default: 5). NOTE: a frozen updated_at is NORMAL for a workflow waiting at a condition — see each row\'s `likely` classification.'),
  workflow_type: z.string().optional().describe('Filter by workflow function name'),
  limit: z.number().int().min(1).max(200).optional().default(50).describe('Max results (default: 50, max: 200)'),
});

export const findOrphanedSignalsSchema = z.object({
  app_id: z.string().optional().default('durable').describe('HotMesh namespace / DB schema (default: durable)'),
  within_hours: z.number().int().min(1).max(720).optional().default(24).describe('Recent time window to scan, in hours (default: 24, max: 720). Bounds the scan of the partitioned worker_streams table — widen deliberately to reach older orphans.'),
  limit: z.number().int().min(1).max(500).optional().default(100).describe('Max results (default: 100, max: 500)'),
});

// ── Faceted routing + set resolve ───────────────────────────────────────────

/** A faceted query over a pond — filter/sort by columns and metadata facets. */
export const facetQuerySchema = z.object({
  role: z.string().describe('Pond role to target (the escalation role)'),
  types: z.array(z.string()).optional().describe('Only rows whose escalation type is one of these'),
  subtypes: z.array(z.string()).optional().describe('Only rows whose escalation subtype is one of these'),
  status: z.string().optional().describe("Status filter (e.g. 'pending')"),
  available: z.boolean().optional().describe('Only rows not currently claimed'),
  facets: z.record(z.any()).optional().describe('Metadata facet equality filters'),
  orderBy: z.array(z.object({
    column: z.string(),
    direction: z.enum(['asc', 'desc']),
  })).optional().describe('Sort order over columns'),
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});

export const resolveByIdsSchema = z.object({
  ids: z.array(z.string()).min(1).describe('Escalation ids to resolve as one set'),
  resolverPayload: z.record(z.any()).describe('Resolution payload applied to every row'),
  metadata: z.record(z.any()).optional().describe('Outcome patch merged into each row'),
});

export const searchByFacetsSchema = facetQuerySchema;

export const claimGroupsSchema = z.object({
  query: facetQuerySchema,
  limit: z.number().int().min(1).optional().describe('Max groups to claim'),
  durationMinutes: z.number().int().min(1).optional().describe('Claim TTL in minutes'),
  sizeFacet: z.string().optional().describe('Metadata key holding the group size'),
});

export const claimByFacetsSchema = z.object({
  query: facetQuerySchema,
  limit: z.number().int().min(1).optional().describe('Max rows to claim'),
  durationMinutes: z.number().int().min(1).optional().describe('Claim TTL in minutes'),
  allOrNone: z.boolean().optional().describe('Commit only if the full limit was acquired'),
});

// ── Escalation analytics ─────────────────────────────────────────────────────

/**
 * The analytics filter — the WHAT of a facet query only. status/available/
 * jeopardy (and row paging) are REJECTED by the API: liveness derives from
 * the interval + measure, paging applies to result groups.
 */
const analyticsFilterSchema = z.object({
  role: z.string().optional().describe('Single pond role to target'),
  roles: z.array(z.string()).optional().describe('Multiple pond roles; no role at all spans every pond (global principals only)'),
  entity: z.string().optional().describe("An entity facet key (e.g. serialNumber): resolves server-side to every role declaring it as entity_facet — the entity's SYSTEM. Mutually exclusive with role/roles."),
  facets: z.record(z.any()).optional().describe('Metadata facet equality filters (metadata @> containment)'),
  anyOf: z.array(z.record(z.any())).optional().describe('Rows carrying ANY of these facet sets (OR, GIN-served; max 200 entries) — target an explicit entity set, e.g. one table page'),
  prefix: z.record(z.string()).optional().describe("Case-insensitive prefix match on facet VALUES (metadata->>key ILIKE 'value%') — the locate affordance for entity keys"),
  block: z.array(z.record(z.any())).optional().describe('Exclude rows carrying ANY of these facet sets'),
  range: z.array(z.object({
    facet: z.string(),
    op: z.enum(['<', '<=', '>', '>=', '=']),
    value: z.number(),
  })).optional().describe('Numeric range predicates over metadata facets'),
  exists: z.array(z.string()).optional().describe('Metadata keys that must be present'),
});

const analyticsWindowSchema = z.object({
  from: z.string().describe('ISO instant, inclusive'),
  to: z.string().describe('ISO instant, exclusive (half-open [from, to))'),
});

export const aggregateByFacetsSchema = z.object({
  query: analyticsFilterSchema.describe('The filter (WHAT only — no status/available/jeopardy)'),
  groupBy: z.object({
    columns: z.array(z.enum(['role', 'subtype', 'status'])).optional().describe('Top-level group columns'),
    facets: z.array(z.string()).optional().describe('Metadata keys to group by (a NULL group key = facet absent on those rows)'),
    state: z.boolean().optional().describe("Group by the derived STATE label: each role contributes per its entity_state_source — its subtypes or itself. Answers 'how do the entities spend their time'. Requires role scope (entity or role/roles); mutually exclusive with states[]."),
  }).describe('Group keys; empty object → one total row'),
  measure: z.union([
    z.object({
      kind: z.literal('membership'),
      asOf: z.string().optional().describe('ISO instant; omit for now. A past instant reconstructs the live set at that moment.'),
    }),
    z.object({
      kind: z.literal('dwell'),
      window: analyticsWindowSchema,
    }),
    z.object({
      kind: z.literal('resolved'),
      window: analyticsWindowSchema.describe('Rows whose resolved_at falls in [from, to); up to a year'),
      bucket: z.enum(['day', 'week', 'month']).optional().describe('Count per UTC calendar bucket; each group carries its bucket start'),
    }),
  ]).describe('membership = rows/entities open at an instant; dwell = open-seconds per group within the window, clipped to it; resolved = rows resolved in the window, optionally per day/week/month (requires role, roles or entity), the trend measure'),
  distinctBy: z.string().optional().describe('membership and resolved: count DISTINCT of this metadata facet (entities, not rows)'),
  states: z.array(z.object({
    name: z.string(),
    match: z.object({
      role: z.string().optional(),
      roles: z.array(z.string()).optional(),
      subtype: z.string().optional(),
      facets: z.record(z.any()).optional(),
      exists: z.array(z.string()).optional(),
    }),
  })).optional().describe('Pure labeling: tag each group with the FIRST matching state name'),
  liveStatuses: z.array(z.string()).optional().describe("Statuses considered live (default ['pending'])"),
  orderBy: z.array(z.object({
    field: z.string().describe('count | dwellSeconds | sampleCount | bucket | a grouped column or facet key'),
    direction: z.enum(['asc', 'desc']).optional(),
  })).optional().describe('Order the RESULT groups'),
  limit: z.number().int().min(1).optional().describe('Max result groups (server-capped; overflow flag when more exist)'),
  offset: z.number().int().min(0).optional(),
});

export const timelineByFacetSchema = z.object({
  facet: z.object({
    key: z.string(),
    value: z.string(),
  }).describe('The entity facet, matched via GIN containment — the stored value must be a JSON string'),
  query: analyticsFilterSchema.optional().describe('Optional extra filter / role scope'),
  window: analyticsWindowSchema.optional().describe('Only intervals overlapping this window (overlap-filtered, not clipped)'),
  select: z.object({
    columns: z.array(z.enum(['role', 'subtype', 'status'])).optional(),
    facets: z.array(z.string()).optional(),
  }).optional().describe('Columns/facets to surface per interval (default: all three columns)'),
  liveStatuses: z.array(z.string()).optional().describe("Statuses considered live (default ['pending'])"),
  order: z.enum(['asc', 'desc']).optional().describe("Interval ordering by start instant (default asc); desc + before pages a long history recent-first"),
  before: z.string().optional().describe('Strict upper bound on startedAt (ISO instant) — the "load earlier" cursor'),
  limit: z.number().int().min(1).optional(),
});

// ── Scan codes ──────────────────────────────────────────────────────────────

export const executeScanCodeSchema = z.object({
  code: z.string().min(1).describe('Raw scan string, e.g. "10:1:SN123" or "10175433211"'),
  actingToken: z.string().optional().describe('An acting-identity grant (eph:v1:acting_identity:*) — verbs run as the badged person'),
  previousActingToken: z.string().optional().describe('The grant an identity scan replaces — best-effort revoked on mint'),
  subject: z.object({
    code: z.string().describe('The raw code that held the subject'),
    escalationId: z.string().describe('The row the hold returned'),
  }).optional().describe('The subject the station is holding (from a prior "held" outcome); subject steps act on it'),
  stationRole: z.string().optional().describe("The role the device is locked to; a badge scan mints under that role's properties.badge_grant"),
});

export const executeScanChoiceSchema = z.object({
  schemeVersion: z.number().int().min(10).max(99),
  category: z.string().regex(/^[0-9]$/),
  stepIndex: z.number().int().min(0),
  choiceIndex: z.number().int().min(0),
  escalationId: z.string().describe('The escalation the CHOICES screen presented'),
  actingToken: z.string().optional().describe('An acting-identity grant — the choice attributes to the badged person'),
});

export const listScanSchemesSchema = z.object({});

const scanDoneSchema = z.object({
  markdown: z.string().describe("What the station says once the write lands, e.g. 'Place it in **{container.containerCode}**.' (template)"),
  afterSeconds: z.number().int().min(0).max(60).optional().describe("Seconds before the station returns, over the role's scan_done.after_seconds"),
  nextPrompt: z.string().optional().describe("The line under the copy, in place of 'Scan the next item' (template)"),
});

const scanStepParamsSchema = z.object({
  resolverPayload: z.record(z.any()).optional(),
  metadata: z.record(z.any()).optional(),
  targetRole: z.string().optional(),
  escalationType: z.string().optional(),
  description: z.string().optional(),
  closeCurrent: z.enum(['resolve', 'cancel']).optional(),
  durationMinutes: z.number().int().min(1).optional(),
  itemKey: z.string().optional().describe("accumulate: item key template, e.g. '{subject.itemId}'"),
  accumulate: z.object({
    containerFacet: z.string().optional().describe('Item mode: the scan names the item; the container shares this facet'),
    containerRoles: z.array(z.string()).optional(),
    container: z.object({
      roles: z.array(z.string()).optional(),
      types: z.array(z.string()).optional(),
      subtypes: z.array(z.string()).optional(),
      facets: z.record(z.any()).optional(),
    }).optional().describe('Which pending accumulator may be the container'),
    reciprocal: z.boolean().optional(),
    from: z.literal('subject').optional().describe('The held subject joins the scanned container (its row is the reciprocal)'),
    into: z.literal('subject').optional().describe("The held subject's row collects the scanned code"),
    item: z.object({
      roles: z.array(z.string()).optional(),
      types: z.array(z.string()).optional(),
      subtypes: z.array(z.string()).optional(),
      facets: z.record(z.any()).optional(),
    }).optional().describe("Into-subject: the scanned code's own pending row, written as the reciprocal in the same statement"),
  }).optional(),
  hold: z.object({
    ttlSeconds: z.number().int().min(5).max(600).optional().describe('Seconds the station holds the subject (default 45)'),
    label: z.string().optional().describe('What the station calls the subject (template)'),
    headline: z.string().optional().describe("Where the item goes, shown largest, e.g. '{item.containerCode}' (template)"),
    subline: z.string().optional().describe("The line under the headline, e.g. '{item.locationName}' (template)"),
    expect: z.object({
      schemes: z.array(z.number().int().min(10).max(99)),
      prompt: z.string().optional().describe('Markdown asking for the next scan (template)'),
    }).optional(),
    show: z.string().optional().describe("A roster field of the held row's form, shown under the hold card"),
    release: z.object({
      label: z.string().optional().describe("Default 'Put it down'"),
      tone: z.enum(['neutral', 'accent']).optional(),
      return: z.string().optional().describe("'home' or a dashboard route; absent, the station stays"),
    }).optional().describe('The button that ends the hold'),
    whenAllIn: scanDoneSchema.optional().describe('With show: the hold ends with this done copy once every roster entry is in'),
  }).optional().describe('hold verb options'),
  fill: z.object({
    into: z.enum(['subject', 'scanned']),
    separator: z.string().length(1).optional().describe("Between a code and its ordinal in batch keys (default '#')"),
    payload: z.record(z.any()).optional(),
    labels: z.string().optional().describe("A per-key map on the batch row naming each entry, e.g. 'envelope.item_labels'"),
    label: z.string().optional().describe("How one entry reads: '{label.<path>}' and '{code}'"),
    prefer: z.string().optional().describe("Into-subject: a per-key map on the batch row naming the value each key belongs to; keys the held subject's target names fill first"),
  }).optional().describe('fill verb options'),
});

const scanChoiceSchema = z.object({
  label: z.string().describe('Button text the associate reads'),
  verb: z.enum(['show-detail', 'claim', 'claim-show-detail', 'release', 'resolve', 'escalate', 'cancel', 'hold']),
  params: scanStepParamsSchema.optional(),
  confirm: z.object({ prompt: z.string() }).optional(),
  requireActingIdentity: z.boolean().optional().describe('The choice executes only under a real acting identity (badge or a write-capable login)'),
  code: z.string().optional().describe('Short token enabling double-scan selection (scan object, then an action card)'),
  done: scanDoneSchema.optional(),
});

export const upsertScanSchemeSchema = z.object({
  version: z.number().int().min(10).max(99).describe('Two-digit scheme version (10-99)'),
  name: z.string().describe('Scheme display name'),
  description: z.string().optional(),
  target_facet: z.string().describe("The metadata key the target resolves against: an escalation metadata key for action schemes, an lt_users.metadata key (e.g. badge_id) for identity schemes"),
  encoding: z.enum(['fixed', 'delimited', 'gtin', 'pattern']).optional().describe('fixed = digits only with a scheme prefix, delimited = text with separators, gtin = manufacturer barcodes (UPC-A/EAN-13/EAN-8/GTIN-14) with no prefix; one rule, category 0; pattern = codes matched by declared regular expressions with no prefix, the code is the target; one rule, category 0'),
  delimiter: z.string().optional().describe('Separator character for delimited encoding (default ":")'),
  target_length: z.number().int().min(1).optional().describe('Target digit count for fixed encoding'),
  kind: z.enum(['action', 'identity']).optional().describe("action = ECA steps over escalations (default); identity = a badge that mints a short-lived acting-identity grant"),
  grant_ttl_seconds: z.number().int().min(1).max(86400).optional().describe('Identity kind: how long a minted acting grant lives'),
  grant_max_uses: z.number().int().min(0).optional().describe('Identity kind: 0 = TTL-bound; n = the grant covers n acts'),
  grant_scope: z.enum(['action', 'subject']).optional().describe("Identity kind: 'action' spends a use per act (default); 'subject' binds to the first held subject it acts on and acts on it freely"),
  patterns: z.array(z.string()).max(10).optional().describe('Pattern encoding: 1-10 regular expressions over the whole code, e.g. "1Z[0-9A-Z]{16}"'),
  precedes_gtin: z.boolean().nullable().optional().describe('Pattern encoding: which reads a digits-only code first beside an enabled gtin scheme; true = these patterns, false = the gtin scheme. Required while an enabled gtin scheme exists'),
  target_match: z.enum(['value', 'member']).optional().describe("'value' = the target facet holds one value (default); 'member' = the facet holds a list and a row matches when the list contains the target (action schemes)"),
  identifier: z.object({
    binders: z.array(z.string()).optional().describe('Roles that may bind and retire this scheme\'s values, besides role managers'),
    exclusiveTarget: z.boolean().optional().describe('A target holds one live value: binding a new one retires the old'),
  }).nullable().optional().describe('Binding settings; left out, the stored settings are kept; null clears them'),
  enabled: z.boolean().optional(),
});

export const upsertScanRuleSchema = z.object({
  scheme_version: z.number().int().min(10).max(99),
  category: z.string().regex(/^[0-9]$/).describe('Single-digit category (0-9)'),
  name: z.string().describe('Friendly label — printed next to the physical code'),
  steps: z.array(z.object({
    query: z.object({
      roles: z.array(z.string()).optional().describe('Expected queue(s)'),
      status: z.enum(['pending', 'resolved', 'cancelled']).optional(),
      availability: z.enum(['available', 'claimed', 'mine', 'any']).optional(),
      facets: z.record(z.any()).optional().describe('Extra metadata guards'),
      types: z.array(z.string()).optional().describe('Escalation types the located row must have (locate-then-act-by-id steps)'),
      subtypes: z.array(z.string()).optional().describe("Escalation subtypes the located row must have, e.g. ['packing']"),
    }),
    cardinality: z.enum(['first', 'many']).optional(),
    verb: z.enum(['show-detail', 'show-list', 'claim', 'claim-show-detail', 'release', 'resolve', 'escalate', 'cancel', 'accumulate', 'present', 'hold', 'fill']),
    confirm: z.object({ prompt: z.string() }).optional(),
    params: scanStepParamsSchema.optional(),
    requireActingIdentity: z.boolean().optional().describe('The step executes only under a real acting identity — a badge grant, or a login whose own write scope covers the step'),
    choices: z.array(scanChoiceSchema).optional().describe("present verb only: the labeled choice set rendered under the located reality"),
    facts: z.array(z.object({
      label: z.string(),
      value: z.string().describe("Template, e.g. '{item.binCode}'"),
    })).optional().describe('present verb only: the facts the station states about the located row, in order'),
    autoSelectSingle: z.boolean().optional().describe('present verb with exactly one confirm-less choice: the scan executes it directly — one scan, one action; an unsatisfied identity requirement still presents the badge stop-over'),
    subject: z.object({
      schemes: z.array(z.number().int().min(10).max(99)),
      claimedByOther: z.enum(['refuse', 'allow']).optional(),
      facets: z.record(z.union([z.string(), z.number(), z.boolean()])).optional()
        .describe("The held row must carry these facet values, else the step is skipped, e.g. { placement: 'unassigned' }"),
    }).optional().describe('The step acts on the held subject and runs only while one from these schemes is held'),
    match: z.object({
      target: z.array(z.string()).optional().describe("The scanned target must equal one of these, e.g. ['{subject.containerCode}']; a lone token naming a list facet ('{subject.offeredContainers}') allows every entry"),
      facets: z.array(z.string()).optional().describe("The located row (the container, or on an into-subject add with item, the item's own row) must share these facets with the subject"),
    }).optional().describe('Checked before the write; a miss refuses with nothing written'),
    refuse: z.object({
      markdown: z.string().describe('What the station says on a failed match (template; may read {container.*})'),
      conflict: z.string().optional().describe('What the station says when the write loses a race'),
      missing: z.string().optional().describe("Subject accumulate: what the station says when the pairing holds but the row the scan names is not found (from-subject: no open container; into-subject with item: no waiting item row). Else the next step runs"),
    }).optional(),
    done: scanDoneSchema.optional(),
    open: z.object({
      label: z.string().optional().describe("Default 'Open'"),
      target: z.enum(['row', 'subject', 'located']).describe('The row the step acted on, the held row, or the scanned code\'s own pending row'),
      list: z.object({
        facets: z.array(z.string()),
        role: z.string().optional(),
      }).optional().describe('Open the list of rows sharing these facets with the target instead of the row'),
      claim: z.boolean().optional().describe('Claim the row as the person acting first; a refused claim opens it read-only'),
    }).optional().describe('An Open button on the hold, done or refusal screen'),
    show: z.string().optional().describe("present verb only: a roster field of the row's form, shown above the choices"),
    follow: z.object({
      roles: z.array(z.string()),
      waitSeconds: z.number().int().optional(),
    }).optional().describe("After this write completes the held subject, hold its next pending row in these roles"),
  })).describe('Ordered condition/action steps — first match wins'),
  fallback: z.object({
    markdown: z.string().optional(),
    route: z.string().optional(),
  }).optional().describe('Rendered when no step matches (identity schemes: the unknown-badge screen)'),
  notPrimed: z.object({
    markdown: z.string().optional(),
    route: z.string().optional(),
  }).optional().describe('The "scan your badge" screen — rendered when an acting identity is required and absent'),
  enabled: z.boolean().optional(),
});

export const deleteScanRuleSchema = z.object({
  scheme_version: z.number().int().min(10).max(99),
  category: z.string().regex(/^[0-9]$/),
});

export const listIdentifierBindingsSchema = z.object({
  scheme: z.number().int().min(10).max(99).describe('The scan scheme the bindings are kept under'),
  raw: z.string().optional().describe('A scanned value: answers its live binding'),
  target: z.string().optional().describe('A target: answers the values bound to it'),
  includeRetired: z.boolean().optional().describe('Retired bindings too, newest first'),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
});
