import type { LoggerOptions } from 'pino';
import type { WorkflowIconName } from './workflow-icons';
import type { EscalationLookupRef } from './escalation';

import type { LTAuthAdapter, LTSSOConfig } from './auth';
import type { CapabilityGate } from './capability';
import type { LTMcpGrant } from './oauth-server';
import type { ScanEncoding, ScanGrantScope, ScanSchemeKind, ScanStep, ScanRuleFallback } from './scan-code';
import type { SchemeIdentifier } from './identifiers';
import type { LTOAuthStartConfig } from './oauth';
import type { LTOAuthServerConfig } from './oauth-server';
import type { LTTelemetryAdapter } from './telemetry';
import type { LTEventAdapter } from './events';
import type { LTMessagingProvider } from './messaging';
import type { DomainDictionary } from './domain-manifest';
import type { LTLoggerAdapter } from './logger';
import type { FleetDef, LineDef } from './machines';
import type { LTBrokerConfig } from './broker';
import type { FleetCodecSource } from '../lib/machines/protocol/codec';
import type { HandoffRowAdapter } from '../services/machines/rows';
import type { NamedReducer } from '../services/machines/gateway/watch/reducers';
import type { MachineHandler } from '../services/machines/gateway/handlers';
import type { LTMaintenanceConfig } from './maintenance';
import type { SecurityHeadersPolicy } from './security-headers';
import type { LTRetentionConfig } from './retention';
import type { LTMcpAdapter } from './mcp';
import type { LTEscalationStrategy } from './escalation-strategy';
import type { LTDurableConfig } from './durable-provider';
import type { LabelTemplateInput, LTLabelTransport } from './labels';
import type { LabelMedia } from '../shared/labels/types';

/**
 * Inline workflow profile declared alongside a worker registration.
 * When present, the config is upserted into `lt_config_workflows` at startup
 * so the dashboard shows forms, roles, and tier badges on first boot.
 *
 * `workflow_type` and `task_queue` are derived automatically from the worker entry.
 * Roles referenced here are auto-created if they don't already exist.
 */
export interface LTWorkerConfig {
  description?: string;
  /** Allow invocation from the dashboard / API. Default: false. */
  invocable?: boolean;
  /**
   * Certify for HITL escalation — the interceptor wraps the workflow with
   * task tracking, escalation handling, and re-run detection. On the
   * insert-if-absent path an omitted flag is derived from roles/consumes
   * presence (the pre-flag behavior). On the code-owned apply path the flag
   * is explicit-only: omitted registers as NOT certified.
   */
  certified?: boolean;
  /** Roles allowed to invoke this workflow. */
  invocationRoles?: string[];
  /** Default role for escalations. Default: 'reviewer'. */
  defaultRole?: string;
  /**
   * Interceptor default for who can claim and resolve interceptor-raised
   * escalations. Escalation formalization lives with the escalation's role
   * (versioned schema) and takes precedence over this list.
   */
  roles?: string[];
  /** JSON template that pre-fills the dashboard invocation form. */
  envelopeSchema?: Record<string, any>;
  /**
   * Opt-in rich invoke form: an x-lt-* JSON Schema. When present the
   * dashboard renders the form from it, submits `data` as the x-lt-bind
   * mapped values with `metadata` from envelopeSchema.metadata, and the
   * invoke API validates `data` against it with the same shared pass (422).
   */
  inputSchema?: Record<string, any>;
  /**
   * Versioned knowledge refs the invoke form reads under `lookup.<as ?? key>`.
   * Each ref pins an immutable edition; validated at boot.
   */
  inputLookups?: EscalationLookupRef[];
  /** A curated icon (WORKFLOW_ICONS) shown in place of the tier glyph on the Invoke page and registry. */
  icon?: WorkflowIconName;
  /**
   * @deprecated The escalation form is a versioned schema owned by the target
   * role, not the workflow. Declare the form on the role; retained only as a
   * legacy fallback.
   */
  resolverSchema?: Record<string, any>;
  /** Upstream workflow types whose output is injected into this workflow's envelope. */
  consumes?: string[];
  /** MCP tool tags for discovery routing. */
  toolTags?: string[];
  /** Cron expression for scheduled execution. */
  cronSchedule?: string;
  /** Bot identity to run as (proxy invocation). */
  executeAs?: string;
  /**
   * Side-effect-free workflow, eligible for `invoke_workflow_read_safe` —
   * the invocation surface exposed to read-scoped MCP callers. Default: false.
   */
  readSafe?: boolean;
  /**
   * Per-entry ownership override. `true` → this profile is compared and
   * applied on every boot (code is source of truth); `false` → the DB owns
   * the row after first insert. Omitted → follows `configSource`.
   */
  reset?: boolean;
}

/**
 * Inline MCP server profile declared alongside a server factory.
 * When present, the config is upserted into `lt_mcp_servers` at startup
 * so the dashboard shows tools, tags, and compile hints on first boot.
 */

/** Static definition of one tool in a built-in MCP server's manifest. */
export interface LTToolManifestEntry {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
  /** Tool only reads data — safe to expose to external MCP consumers without write permission. */
  read_safe?: boolean;
  /** Capability an external `/mcp` caller needs. Unlabelled tools are hidden at `/mcp`. */
  gate?: CapabilityGate;
  /** Grant the caller's OAuth client must also hold; such a tool answers to no other caller. */
  grant?: LTMcpGrant;
}
export interface LTMcpServerConfig {
  description?: string;
  tags?: string[];
  /** Capability category for the Capabilities view (e.g., 'Communication', 'Analysis', 'Data'). */
  category?: string;
  /** Hints for the MCP orchestrator when compiling deterministic pipelines. */
  compileHints?: string;
  /** OAuth providers required by this server's tools (e.g., ['google']). */
  credentialProviders?: string[];
  /** When true, all tools on this server require an AI API key. Server is hidden when no key is configured. */
  aiRequired?: boolean;
  /** Tool manifest — static JSON schema definitions for each tool. */
  toolManifest?: LTToolManifestEntry[];
  /**
   * Per-entry ownership override. `true` → description, tags, category,
   * compile hints, and credential providers are compared and applied on every
   * boot (runtime state — tool manifest, connection status — is never
   * touched); `false` → the DB owns the row after first insert. Omitted →
   * follows `configSource`.
   */
  reset?: boolean;
}

/**
 * Declarative agent configuration for startup seeding.
 * Schedules and subscriptions are peers — both are "when X, run Y as Z".
 */
export interface LTAgentConfig {
  name: string;
  description?: string;
  goals?: string;
  rules?: string;
  /** Default: 'active' */
  status?: string;
  knowledge_domain?: string;

  /** Cron-triggered reactions */
  schedules?: Array<{
    cron: string;
    reaction_type?: 'durable' | 'pipeline';
    workflow_type?: string;
    pipeline_id?: string;
    envelope?: Record<string, any>;
    execute_as?: string;
  }>;

  /** Event-triggered reactions */
  subscriptions?: Array<{
    topic: string;
    reaction_type: 'durable' | 'pipeline' | 'mcp_query';
    workflow_type?: string;
    pipeline_id?: string;
    mcp_prompt?: string;
    input_mapping?: Record<string, any>;
    filter?: Record<string, any>;
    execute_as?: string;
  }>;

  /**
   * Per-entry ownership override. `true` → the agent's declared fields and
   * subscriptions are compared and applied on every boot (subscriptions not
   * declared in code are reported, never deleted); `false` → the DB owns the
   * rows after first insert. Omitted → follows `configSource`.
   */
  reset?: boolean;
}

/**
 * Declarative topic catalog entry for startup seeding.
 * Apps declare what they publish so agents can discover and subscribe.
 */
export interface LTTopicConfig {
  topic: string;
  description?: string;
  /** Defaults to first segment of topic, or 'app' for app.* topics. */
  category?: string;
  /** JSON Schema describing the event.data shape. */
  payload_schema?: Record<string, any>;
  /** Concrete example of event.data. */
  example_payload?: Record<string, any>;
  tags?: string[];
  /**
   * When `true`, overwrite the DB entry from config on every boot.
   * Config becomes source of truth — description, schema, tags are
   * reset to match what's declared in code. Without this flag, the
   * DB owns the record after first insert (insert-if-absent).
   *
   * Use this when the topic definition lives in git and should be
   * managed through the CI/CD lifecycle.
   */
  reset?: boolean;
}

/**
 * Declarative role registration. The role is created if missing and its
 * metadata written through the same versioned write path the dashboard uses:
 * a changed form_schema/metadata_schema pair advances the role's schema
 * version and snapshots the prior shape, so in-flight escalations keep the
 * form they were created against. Only declared fields are written —
 * omitted fields are never touched.
 *
 * Ownership follows `configSource` (overridable per entry with `reset`):
 * code-owned roles are compared and applied on every boot; db-owned roles
 * receive their metadata once at creation and belong to the DB afterward.
 */
export interface LTMachinesConfig {
  /**
   * The fleets this deployment hears: each the machines one gateway listens to and the codec they
   * speak. One replica leads each fleet; the others stand by. Empty when every fleet comes through the API.
   */
  fleets?: FleetDef[];
  /** @deprecated Declare `fleets`. */
  lines?: LineDef[];
  /** Transport settings; defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** Declare each fleet's station, exit and operator roles where `roles` does not. Default true. */
  declareRoles?: boolean;
  /** The codec of every fleet that names none; the generic line protocol under MACHINE_TOPIC_ROOT by default. */
  codec?: FleetCodecSource;
  /** @deprecated Give the fleet its `codec`. */
  codecs?: Record<string, FleetCodecSource>;
  /** Reads the host's rows into machine handoffs; the standard handoff facets by default. */
  rows?: HandoffRowAdapter;
  /**
   * Reducers a machine watch may name in its aggregates, beyond the built-ins (latest, first, max,
   * min, count, sum): `(prev, value, event) => next`. Code the deployment owns; a watch names it.
   */
  reducers?: Readonly<Record<string, NamedReducer>>;
  /**
   * Handlers a codec may name on a request or notice (`handle`): each answers or records the
   * message in place, with no row and no workflow, or parks it as it would be with none. Code the
   * deployment owns; it may run twice for one message, so its writes are keyed by the message's ref.
   */
  handlers?: Readonly<Record<string, MachineHandler>>;
}

export interface LTRoleConfig {
  role: string;
  title?: string;
  description?: string;
  /** JSON Schema for the escalation resolve form (versioned). */
  form_schema?: Record<string, any>;
  /** JSON Schema for lt_escalations.metadata under this role (versioned with form_schema). */
  metadata_schema?: Record<string, any>;
  /** x-lt-* contract formatting the role-scoped escalation list page (independently versioned). */
  list_schema?: Record<string, any>;
  /** Free-form bag plus the reserved keys (on_cancel, on_timeout, worked_by,
   *  kiosk, link_variables — the last declares `{ name, label?, default? }`
   *  facet variables that members bind per device for templated pins). */
  properties?: Record<string, any>;
  ops_visible?: boolean;
  /** Make this role's sequence the home Pace Board's default segment (single-holder). */
  ops_home_default?: boolean;
  parent_role?: string;
  /** Upstream-input roles from other sequences (replace semantics when declared). */
  upstream_roles?: string[];
  /** Roles this role may escalate to (replace semantics when declared). */
  escalation_targets?: string[];
  /** Pinned-view seeds handed to members: [{ label, url, badge? }]. */
  default_pins?: { label: string; url: string; badge?: boolean }[];
  /**
   * Named portal views: each a matrix of pin cells (1..4 rows of 1..6) rendered
   * as one page at /portal/:role/:key, with optional count tiles above the
   * panels (the live total of a list URL, with a blurb). Members pick a portal
   * from the global menu.
   */
  portals?: {
    key: string;
    label: string;
    rows: { label: string; url: string; badge?: boolean }[][];
    counts?: { label: string; url: string; blurb?: string }[];
  }[];
  /** Server-side resolver schema validation for this role. */
  enforce_schema?: boolean;
  sla_minutes?: number;
  target_per_hour?: number;
  worker_count?: number;
  priority_threshold_minutes?: number;
  priority_facet?: string;
  entity_facet?: string;
  entity_state_source?: 'role' | 'subtype';
  /**
   * Per-entry ownership override. `true` → compared and applied on every
   * boot; `false` → db-owned after creation. Omitted → follows `configSource`.
   */
  reset?: boolean;
}

/**
 * One rule (category) of a declared scan scheme. Categories are single
 * digits; a rule needs at least one step or a fallback.
 */
export interface LTScanRuleConfig {
  /** Single digit '0'-'9'. */
  category: string;
  name: string;
  steps: ScanStep[];
  fallback?: ScanRuleFallback;
  /** Shown when the scan arrives with no primed work surface. */
  notPrimed?: ScanRuleFallback;
  enabled?: boolean;
}

/**
 * A label template declared with its scan scheme: what one printed label
 * shows. `codes` name the scheme's rules by category, each with a caption
 * (default: the rule's name) and a band tone for black-only stock.
 */
export type LTLabelTemplateConfig = Omit<LabelTemplateInput, 'scheme_version'>;

/** Label sheet settings: printer transports, extra media presets, the default media. */
export interface LTLabelsConfig {
  /** Named routes from issued labels to printers; a job sends with output `transport:<name>`. */
  transports?: Record<string, LTLabelTransport>;
  /** Extra media presets (label stock the shipped presets do not cover). */
  media?: LabelMedia[];
  /** The media id a job prints on when neither the job nor the template names one. */
  defaultMedia?: string;
  /**
   * Identity keys (badge tokens) leave user reads, are refused in wholesale
   * metadata writes, and are set only with credentialIssuer. Default true;
   * false keeps the earlier user API behavior.
   */
  protectIdentityKeys?: boolean;
  /** TrueType/OpenType bytes for PDF label text beyond Latin-1; Helvetica otherwise. */
  font?: { regular: Uint8Array; bold?: Uint8Array };
}

/**
 * Declarative scan scheme registration — the scheme and its rules are one
 * ownership unit, owned per `configSource` (overridable per entry with
 * `reset`). Code-owned schemes are compared and applied on every boot;
 * db-owned schemes are insert-if-absent.
 */
export interface LTScanSchemeConfig {
  /** Scheme version prefix, 10-99. The scheme's identity. */
  version: number;
  name: string;
  description?: string | null;
  /** The escalation metadata facet a scanned target resolves against. */
  target_facet: string;
  encoding?: ScanEncoding;
  delimiter?: string;
  /**
   * Fixed encoding: the target's digit count. Delimited identity schemes:
   * the length of a generated badge (8 to 64, default 10); scans of any
   * length still resolve.
   */
  target_length?: number | null;
  /** 'action' (default) or 'identity' (badge grants). */
  kind?: ScanSchemeKind;
  grant_ttl_seconds?: number | null;
  grant_max_uses?: number;
  /** Identity kind: 'action' (default) spends a use per act; 'subject' binds to one held subject. */
  grant_scope?: ScanGrantScope;
  enabled?: boolean;
  /** Binding settings: who may bind this scheme's values, and whether a target holds one live value. Left out, the stored settings stay. */
  identifier?: SchemeIdentifier;
  /** The scheme's rules, one per category. */
  rules?: LTScanRuleConfig[];
  /** Label templates that print this scheme's codes, owned with the scheme. */
  labels?: LTLabelTemplateConfig[];
  /**
   * Per-entry ownership override for the scheme AND its rules. `true` →
   * compared and applied on every boot; `false` → the DB owns the rows after
   * first insert. Omitted → follows `configSource`.
   */
  reset?: boolean;
}

/**
 * Declarative graph (YAML/DAG) workflow registered at startup — the graph-form
 * peer of a `workers` entry (which registers a procedural workflow). Hand-author
 * the HotMesh YAML; no MCP server or LLM Designer is required. Each flow is
 * created insert-if-absent, then deployed and activated, and appears under
 * Orchestrate › Graph in the dashboard.
 */
export interface LTGraphWorkflowConfig {
  /** Tool name (snake_case). Unique within the namespace. */
  name: string;
  description?: string;
  /** Raw HotMesh YAML — an `app:` block with one or more `graphs:`. */
  yaml: string;
  /** Namespace / app_id (lowercase alphanumeric). Default: 'graph'. */
  namespace?: string;
  /** JSON Schema for the graph's input — pre-fills the dashboard run form. */
  inputSchema?: Record<string, any>;
  /** JSON Schema for the graph's output — shown on the detail page. */
  outputSchema?: Record<string, any>;
  /** Classification tags for discovery. */
  tags?: string[];
}

export interface LTStartConfig {
  /**
   * Who owns declared configuration after first boot.
   *
   * - `'db'` (default) — declarations are seeded insert-if-absent; the DB
   *   owns each record once it exists, and code/DB drift is warn-logged.
   * - `'code'` — declarations are compared and applied on EVERY boot; code
   *   is the source of truth and dashboard edits to declared surfaces are
   *   replaced at the next deploy. Records present in the DB but absent from
   *   code are reported at boot, never deleted. Versioned role schemas
   *   advance (snapshot + increment) when the declared schema differs —
   *   version lineage only grows.
   *
   * Every declarable entry (worker config, role, topic, MCP server, agent)
   * accepts a per-entry `reset` override in either direction.
   */
  configSource?: 'code' | 'db';

  /** PostgreSQL connection. Provide individual fields or a connectionString. */
  database: {
    host?: string;
    port?: number;
    user?: string;
    password?: string;
    database?: string;
    connectionString?: string;
    /**
     * SSL/TLS configuration for the PostgreSQL connection.
     * Pass `true` to enable with defaults, `false` to disable, or an object
     * matching Node `tls.connect()` options (e.g. `{ rejectUnauthorized: false }`
     * for VPC connections without a certificate).
     */
    ssl?: boolean | Record<string, unknown>;
  };

  /** Embedded API server. Default: enabled on port 3000. */
  server?: {
    enabled?: boolean;
    port?: number;
    /**
     * Security headers on every response. Default: none, or what
     * LT_SECURITY_HEADERS selects. An embedding host calls
     * `adapter.setSecurityHeaders()` instead.
     */
    securityHeaders?: SecurityHeadersPolicy;
    /** Origins allowed to open the Socket.IO connection. Default: any, or LT_SOCKET_CORS_ORIGINS. */
    socketCorsOrigins?: string[];
  };

  /**
   * Workflow workers to start. Each entry registers a worker on the given queue.
   *
   * Pass a function for normal workers. Pass a **string name** with
   * `connection: { readonly: true }` for dashboard/observer mode — a no-op
   * worker is created automatically so the workflow appears in discovery
   * and can be invoked without competing for work.
   *
   * @example
   * ```typescript
   * workers: [
   *   // Normal worker — runs the workflow
   *   { taskQueue: 'my-queue', workflow: myWorkflow },
   *   // Readonly observer — discovers and invokes without competing for work
   *   { taskQueue: 'ingest', workflow: 'orderPipeline', connection: { readonly: true } },
   * ]
   * ```
   */
  workers?: Array<{
    taskQueue: string;
    /** Workflow function, or a string name when registering a readonly observer. */
    workflow: ((...args: any[]) => any) | string;
    /**
     * Optional overrides merged onto the HotMesh connection/provider config.
     * Common fields: `readonly` (observe without consuming work),
     * `retry` (stream-level retry policy with backoff).
     */
    connection?: { readonly?: boolean; retry?: Record<string, unknown> };
    /** Inline workflow profile — auto-seeds dashboard forms, roles, and tier on startup. */
    config?: LTWorkerConfig;
  }>;

  /** Interceptor defaults applied when a workflow escalates. */
  interceptor?: {
    defaultRole?: string;
  };

  /**
   * Dashboard feature flags. Defaults are permissive (everything shown); set a
   * flag to `false` to hide that affordance. Surfaced to the dashboard via
   * `/api/settings` as `features`.
   */
  features?: {
    /** Show the DB Maintenance admin page (nav + route). Default: true. */
    dbMaintenance?: boolean;
    /**
     * Pace Board for every login: station metrics (aggregate counts and
     * trends, never item content) span all roles for any authenticated user,
     * and the board leads everyone's home page. Default: true. Set false to
     * scope metrics back to role membership (deployments provisioning
     * external one-time accounts).
     */
    publicPaceBoard?: boolean;
    /**
     * Scan-code input surfaces (header scan affordance, panel, keyboard-wedge
     * capture) for every persona. Opt-in: default false. Set true for
     * deployments where scanners drive the floor workflow.
     */
    scanCodes?: boolean;
  };
  /**
   * Global search bar (dashboard header). Opt-in. `facets` lists the metadata
   * facet names the picklist offers; `escalationId` and `workflowId` are
   * always present. Env overrides: LT_SEARCH_BAR, LT_SEARCH_FACETS (csv).
   */
  search?: { enabled?: boolean; facets?: string[] };

  /**
   * Dashboard display. `timeZone` (an IANA name, e.g. "America/Chicago")
   * renders every dashboard date in that zone, so a floor reads its own time
   * on every screen. Unset, dates render in the viewer's browser zone.
   */
  display?: { timeZone?: string };

  /**
   * White-label branding. The `appName` replaces "LongTail" in the dashboard
   * header. Defaults to "LongTail" when omitted.
   *
   * `customCss` and `themes` give the deployment full control of the design
   * system: every color, type, and spacing knob in the dashboard flows through
   * a `--lt-*` CSS variable, so a registered stylesheet restyles the entire
   * product — the built-in pages and the generated x-lt-* forms alike. The
   * CSS is served at `GET /api/settings/custom.css` and loaded before first
   * paint.
   */
  branding?: {
    /** Product name shown in the dashboard header. Default: "LongTail". */
    appName?: string;
    /** Raw CSS appended to the dashboard stylesheet (served at /api/settings/custom.css). */
    customCss?: string;
    /**
     * Registered themes — each appears in the header theme picker alongside
     * the built-ins. Author the css under a `[data-theme='<id>']` selector
     * overriding the `--lt-*` variables.
     */
    themes?: Array<{
      /** Theme id — the `data-theme` attribute value. */
      id: string;
      /** Label shown in the theme picker. */
      label: string;
      /** Swatch color (hex) for the picker chip. */
      swatch: string;
      /** CSS block scoped to `[data-theme='<id>']`. */
      css: string;
      /** Marks a dark-surface theme. */
      dark?: boolean;
    }>;
  };

  /** Authentication. Defaults to the built-in JWT adapter using JWT_SECRET. */
  auth?: {
    /** JWT secret for the built-in adapter. */
    secret?: string;
    /** Replace the built-in JWT adapter entirely. */
    adapter?: LTAuthAdapter;
    /** OAuth/OIDC configuration for identity and resource OAuth. */
    oauth?: LTOAuthStartConfig;
    /** SSO for embedded deployments. Host auth is trusted; users are
     *  JIT-provisioned in lt_users from the resolved identity. */
    sso?: LTSSOConfig;
    /** OAuth authorization server for MCP clients connecting to `/mcp`. */
    oauthServer?: LTOAuthServerConfig;
  };

  /** OpenTelemetry. Register before workers start. */
  telemetry?: {
    honeycomb?: { apiKey: string; serviceName?: string; endpoint?: string; traceUrl?: string };
    adapter?: LTTelemetryAdapter;
  };

  /**
   * Messaging: pub/sub and durable streams, shared by events and the machine
   * surface. NATS (with JetStream for durable streams) is the provider to
   * deploy; LT_MESSAGING with LT_NATS_* configures the same from the
   * environment. Omitted, Long Tail runs without it.
   */
  messaging?: {
    /** A provider of your own; wins over everything else. */
    provider?: LTMessagingProvider;
    nats?: {
      url: string;
      token?: string;
      user?: string;
      password?: string;
      /** How browsers reach events: a public WebSocket URL, or a NATS WebSocket target proxied through this server. */
      ws?: { url?: string; proxy?: string; token?: string };
    };
    /** In-process only; for tests and single-process development. */
    memory?: boolean;
  };

  /** Milestone event publishing. `events.nats` configures the same NATS connection as `messaging.nats`. */
  events?: {
    nats?: {
      url?: string;
      wsUrl?: string;
      /** Internal NATS WebSocket target to proxy through this server (e.g. ws://nats:9222). Enables the /nats-ws proxy route. */
      wsProxy?: string;
      subjectPrefix?: string;
      token?: string;
    };
    adapters?: LTEventAdapter[];
  };

  /** Structured logging. Defaults to console.* when omitted. */
  logging?: {
    pino?: LoggerOptions;
    adapter?: LTLoggerAdapter;
  };

  /**
   * Database maintenance schedule (opt-in).
   * - `true` → default weekly Sunday 2 AM cleanup
   * - `false` or `undefined` → disabled (default)
   * - `LTMaintenanceConfig` → custom schedule and rules
   */
  maintenance?: LTMaintenanceConfig | boolean;

  /**
   * Guided retention minimums (opt-in). Each target's minimum keeps rows
   * completed or processed within that many days out of every cleanup.
   * Omitted targets keep their defaults: 30 days, escalations 90; 0 allows any age.
   */
  retention?: LTRetentionConfig;

  /**
   * Escalation strategy. Controls what happens when a resolver submits.
   * - `'default'` or omitted → standard re-run (today's behavior)
   * - `'mcp'` → enables MCP triage orchestrator for `needsTriage` resolutions
   * - `adapter` → replace with a custom `LTEscalationStrategy`
   */
  escalation?: {
    strategy?: 'default' | 'mcp';
    adapter?: LTEscalationStrategy;
  };

  /**
   * The durable engine running customer workflows. Omit for HotMesh. With a
   * provider such as Temporal or DBOS, workflows open escalations through
   * `POST /api/escalations/waits` and the relay delivers each terminal outcome.
   * HotMesh-only surfaces (YAML, pipelines, control plane, triage) are off.
   */
  durable?: LTDurableConfig;

  /**
   * Seed data applied after migrations, before workers start.
   *
   * `admin` creates a superadmin user on first boot (idempotent).
   * The seeded user's UUID is returned as `LTInstance.adminUserId`
   * so callers can pass it directly to `createClient()`.
   *
   * @example
   * ```typescript
   * const lt = await start({
   *   database: { connectionString: dbUrl },
   *   seed: {
   *     admin: {
   *       externalId: 'system',
   *       displayName: 'System',
   *       email: 'system@app.internal',
   *     },
   *   },
   *   workers: [...],
   * });
   *
   * const client = createClient({ auth: { userId: lt.adminUserId } });
   * ```
   */
  seed?: {
    admin?: {
      /** Unique external identifier for the admin user. */
      externalId: string;
      /** Display name. Defaults to externalId if omitted. */
      displayName?: string;
      /** Email address. Optional. */
      email?: string;
      /** Initial password. Optional — omit for service accounts that never log in. */
      password?: string;
    };
  };

  /**
   * Load example workflows and seed sample data on startup.
   * When `true`, appends the built-in example workers and starts
   * a few sample workflows so the dashboard has data immediately.
   */
  examples?: boolean;

  /**
   * Declarative role registrations — titles, versioned form/list schemas,
   * escalation targets, and ops dials, owned per `configSource`.
   */
  roles?: LTRoleConfig[];

  /**
   * Machines as resolvers. For each line, one replica runs a gateway that
   * reads the line's machines over MQTT and resolves the escalation rows
   * parked on its machine roles, as each machine's bot account. Workflows
   * park the same rows they park for people. Transports are chosen by
   * MACHINE_* environment variables (see services/machines/config.ts).
   */
  machines?: LTMachinesConfig;

  /**
   * Brokers: loops that match one escalation to another. One container across
   * the deployment runs them all, as each broker's bot account, waking on
   * events from the broker's roles and on an interval.
   */
  brokers?: LTBrokerConfig[];

  /**
   * Declarative scan schemes (with their rules), owned per `configSource` /
   * per-entry `reset`. Declaring schemes states intent — the pass runs
   * whether or not the dashboard scan affordances (`features.scanCodes`) are
   * enabled.
   */
  scanSchemes?: LTScanSchemeConfig[];

  /** Label sheets: printer transports, extra media presets and the default media. */
  labels?: LTLabelsConfig;

  /** Declarative topic catalog entries, owned per `configSource` / per-entry `reset`. */
  topics?: LTTopicConfig[];

  /** Declarative agent configurations, owned per `configSource` / per-entry `reset`. */
  agents?: LTAgentConfig[];

  /**
   * Declarative graph (YAML/DAG) workflows — the graph-form peer of `workers`.
   * Each is created (insert-if-absent), deployed, and activated at startup with
   * no MCP/LLM Designer involved. Hand-author the HotMesh YAML and it runs.
   */
  graphWorkflows?: LTGraphWorkflowConfig[];

  /** MCP (Model Context Protocol) integration. */
  mcp?: {
    /** Built-in MCP server (human queue) configuration. */
    server?: {
      /** Enable the built-in human-queue MCP server. Default: true. */
      enabled?: boolean;
      /** Server name reported to MCP clients. Default: 'long-tail-human-queue'. */
      name?: string;
    };
    /** MCP server IDs to auto-connect on startup. */
    autoConnect?: string[];
    /**
     * Custom MCP server factories to register alongside the built-in ones.
     * Key = server name, value = factory function or `{ factory, config }` object.
     * When `config` is provided, the server definition is auto-seeded into
     * `lt_mcp_servers` at startup (tags, compile hints, credential providers, tool manifest).
     */
    serverFactories?: Record<string, (() => any) | { factory: () => any; config: LTMcpServerConfig }>;
    /** Replace the built-in MCP adapter entirely. */
    adapter?: LTMcpAdapter;
    /**
     * Path to a JSON DomainDictionary — the deployment's ontology (jargon
     * terms mapped to roles/workflows/facets/verbs, plus runbooks). Resolved
     * relative to the host process cwd and SEEDED into `lt_domain` at boot
     * (insert-if-absent with drift + reference warnings; never fails boot).
     * The DB row is the runtime truth: edit live via PUT /api/domain, which
     * validates role/workflow references against the live registries. Exposed
     * through the MCP `instructions` index and the `get_domain_context` tool.
     */
    domainDictionaryPath?: string;
    /**
     * The DomainDictionary declared inline, the same document a
     * `domainDictionaryPath` file holds. Seeded and applied exactly as the
     * file is. Declare one of the two; both set is a startup error.
     */
    domainDictionary?: DomainDictionary;
    /**
     * Ownership override for the domain dictionary. `true` → the document is
     * compared and applied on every boot (a changed document bumps the
     * dictionary version, exactly like a PUT); `false` → the DB owns the
     * document after first insert. Omitted → follows `configSource`.
     */
    domainDictionaryReset?: boolean;
    /**
     * Controls which tools are exposed when this instance acts as an MCP server.
     * All fields are optional — omit the entire object for unrestricted access.
     */
    exposure?: {
      /** Only expose tools marked `read_safe: true`. Default: false. */
      readOnly?: boolean;
      /** Hide servers with `aiRequired: true` when no AI API key is configured. Default: true. */
      hideAiWhenUnavailable?: boolean;
      /** When set, only these server IDs are exposed. */
      allowServers?: string[];
      /** Server IDs to exclude from exposure. */
      denyServers?: string[];
      /**
       * Expose `read_escalation_file`, which returns the bytes of a file a row
       * names to a caller who may read the row. Default: LT_MCP_ESCALATION_FILE_READ, else false.
       */
      escalationFileRead?: boolean;
    };
  };
}

export interface LTInstance {
  /** Durable client for starting workflows and querying state. */
  client: any;
  /** Graceful shutdown — stops workers, server, and adapters. */
  shutdown: () => Promise<void>;
  /**
   * UUID of the seeded admin user (when `seed.admin` was provided).
   * Pass to `createClient({ auth: { userId: adminUserId } })`.
   */
  adminUserId?: string;
}
