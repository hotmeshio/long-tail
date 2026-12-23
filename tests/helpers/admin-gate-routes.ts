/**
 * Every route in the route files that carry an admin, builder or
 * role-manager gate, with the gate that guards it today (`none` means
 * `requireAuth` only). Paths are relative to `/api`.
 */

export type Gate = 'none' | 'admin' | 'builder' | 'roleManager';

export interface GatedRoute {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  gate: Gate;
  body?: unknown;
}

/** The 401/403 bodies the gates return, and nothing a handler returns. */
export const GATE_DENIALS = [
  'Forbidden',
  'Forbidden: admin access required',
  'Forbidden: builder access required',
  'Forbidden: role-management access required',
  'Forbidden: workflow read access required',
];

const ID = '00000000-0000-4000-8000-0000000000c1';

export const GATED_ROUTES: GatedRoute[] = [
  // routes/users.ts
  { method: 'GET', path: '/users', gate: 'none' },
  { method: 'POST', path: '/users/names', gate: 'none', body: { ids: [ID] } },
  { method: 'GET', path: '/users/system-property-keys', gate: 'none' },
  { method: 'GET', path: `/users/${ID}`, gate: 'none' },
  { method: 'POST', path: '/users', gate: 'builder', body: {} },
  { method: 'PUT', path: `/users/${ID}`, gate: 'builder', body: {} },
  { method: 'PATCH', path: `/users/${ID}/properties`, gate: 'builder', body: {} },
  { method: 'DELETE', path: `/users/${ID}`, gate: 'builder' },
  { method: 'GET', path: `/users/${ID}/roles`, gate: 'none' },
  { method: 'DELETE', path: `/users/${ID}/roles/sample-role`, gate: 'admin' },
  { method: 'GET', path: `/users/${ID}/personas`, gate: 'none' },
  { method: 'POST', path: `/users/${ID}/personas`, gate: 'roleManager', body: {} },
  { method: 'DELETE', path: `/users/${ID}/personas/sample-persona`, gate: 'roleManager' },

  // routes/roles.ts
  { method: 'GET', path: '/roles', gate: 'none' },
  { method: 'GET', path: '/roles/details', gate: 'none' },
  { method: 'POST', path: '/roles', gate: 'roleManager', body: {} },
  { method: 'GET', path: '/roles/escalation-chains', gate: 'none' },
  { method: 'POST', path: '/roles/escalation-chains', gate: 'roleManager', body: {} },
  { method: 'DELETE', path: '/roles/escalation-chains', gate: 'roleManager', body: {} },
  { method: 'PATCH', path: '/roles/sample-role', gate: 'roleManager', body: {} },
  { method: 'GET', path: '/roles/sample-role/schema', gate: 'none' },
  { method: 'GET', path: '/roles/sample-role/schema/versions', gate: 'none' },
  { method: 'GET', path: '/roles/sample-role/list-schema', gate: 'none' },
  { method: 'GET', path: '/roles/sample-role/list-schema/versions', gate: 'none' },
  { method: 'GET', path: '/roles/sample-role/escalation-targets', gate: 'none' },
  { method: 'PUT', path: '/roles/sample-role/escalation-targets', gate: 'roleManager', body: {} },
  { method: 'DELETE', path: '/roles/sample-role', gate: 'roleManager' },

  // routes/personas.ts (router-level gate)
  { method: 'GET', path: '/personas', gate: 'roleManager' },
  { method: 'POST', path: '/personas', gate: 'roleManager', body: {} },
  { method: 'POST', path: '/personas/seed', gate: 'roleManager', body: {} },
  { method: 'GET', path: '/personas/sample-persona', gate: 'roleManager' },
  { method: 'PATCH', path: '/personas/sample-persona', gate: 'roleManager', body: {} },
  { method: 'DELETE', path: '/personas/sample-persona', gate: 'roleManager' },
  { method: 'PUT', path: '/personas/sample-persona/roles/sample-role', gate: 'roleManager', body: {} },
  { method: 'DELETE', path: '/personas/sample-persona/roles/sample-role', gate: 'roleManager' },

  // routes/bot-accounts.ts (router-level gate)
  { method: 'GET', path: '/bot-accounts', gate: 'builder' },
  { method: 'GET', path: `/bot-accounts/${ID}`, gate: 'builder' },
  { method: 'POST', path: '/bot-accounts', gate: 'builder', body: {} },
  { method: 'PUT', path: `/bot-accounts/${ID}`, gate: 'builder', body: {} },
  { method: 'DELETE', path: `/bot-accounts/${ID}`, gate: 'builder' },
  { method: 'GET', path: `/bot-accounts/${ID}/roles`, gate: 'builder' },
  { method: 'POST', path: `/bot-accounts/${ID}/roles`, gate: 'builder', body: {} },
  { method: 'DELETE', path: `/bot-accounts/${ID}/roles/sample-role`, gate: 'builder' },
  { method: 'GET', path: `/bot-accounts/${ID}/api-keys`, gate: 'builder' },
  { method: 'POST', path: `/bot-accounts/${ID}/api-keys`, gate: 'builder', body: {} },
  { method: 'DELETE', path: `/bot-accounts/${ID}/api-keys/${ID}`, gate: 'builder' },

  // routes/workflows/config.ts
  { method: 'GET', path: '/workflows/config', gate: 'none' },
  { method: 'GET', path: '/workflows/sampleType/config', gate: 'none' },
  { method: 'GET', path: '/workflows/sampleType/input-lookups', gate: 'none' },
  { method: 'PUT', path: '/workflows/sampleType/config', gate: 'admin', body: {} },
  { method: 'DELETE', path: '/workflows/sampleType/config', gate: 'admin' },

  // routes/knowledge.ts (router-level gate, reads included)
  { method: 'GET', path: '/knowledge/domains', gate: 'builder' },
  { method: 'GET', path: '/knowledge/entries?domain=d', gate: 'builder' },
  { method: 'GET', path: '/knowledge/entry?domain=d&key=k', gate: 'builder' },
  { method: 'GET', path: '/knowledge/entry/versions?domain=d&key=k', gate: 'builder' },
  { method: 'POST', path: '/knowledge/entry', gate: 'builder', body: {} },
  { method: 'DELETE', path: '/knowledge/entry', gate: 'builder', body: {} },
  { method: 'PUT', path: '/knowledge/field', gate: 'builder', body: {} },
  { method: 'DELETE', path: '/knowledge/field', gate: 'builder', body: {} },

  // routes/domain.ts
  { method: 'GET', path: '/domain', gate: 'none' },
  { method: 'PUT', path: '/domain', gate: 'admin', body: {} },

  // routes/scan-codes.ts
  { method: 'POST', path: '/scan-codes/execute', gate: 'none', body: {} },
  { method: 'POST', path: '/scan-codes/execute-choice', gate: 'none', body: {} },
  { method: 'GET', path: '/scan-codes/schemes', gate: 'none' },
  { method: 'GET', path: '/scan-codes/schemes/1', gate: 'none' },
  { method: 'PUT', path: '/scan-codes/schemes/1', gate: 'roleManager', body: {} },
  { method: 'DELETE', path: '/scan-codes/schemes/1', gate: 'roleManager' },
  { method: 'GET', path: '/scan-codes/schemes/1/actions', gate: 'none' },
  { method: 'GET', path: '/scan-codes/schemes/1/actions/sample', gate: 'none' },
  { method: 'PUT', path: '/scan-codes/schemes/1/actions/sample', gate: 'roleManager', body: {} },
  { method: 'DELETE', path: '/scan-codes/schemes/1/actions/sample', gate: 'roleManager' },

  // routes/labels.ts (print access is checked by the service, per template)
  { method: 'GET', path: '/labels/templates', gate: 'none' },
  { method: 'GET', path: '/labels/templates/sample', gate: 'none' },
  { method: 'PUT', path: '/labels/templates/sample', gate: 'roleManager', body: {} },
  { method: 'DELETE', path: '/labels/templates/sample', gate: 'roleManager' },
  { method: 'GET', path: '/labels/media', gate: 'none' },
  { method: 'GET', path: '/labels/transports', gate: 'none' },
  { method: 'POST', path: '/labels/preview', gate: 'none', body: {} },
  { method: 'GET', path: '/labels/jobs', gate: 'none' },
  { method: 'GET', path: `/labels/jobs/${ID}`, gate: 'none' },

  // routes/announcements.ts
  { method: 'GET', path: '/announcements', gate: 'none' },
  { method: 'POST', path: '/announcements', gate: 'roleManager', body: {} },
  { method: 'DELETE', path: `/announcements/${ID}`, gate: 'roleManager' },

  // routes/maintenance.ts
  { method: 'GET', path: '/config/maintenance', gate: 'none' },
  { method: 'PUT', path: '/config/maintenance', gate: 'none', body: {} },

  // routes/retention.ts
  { method: 'GET', path: '/maintenance/retention/policy', gate: 'builder' },
  { method: 'POST', path: '/maintenance/retention/plans', gate: 'builder', body: {} },
  { method: 'GET', path: '/maintenance/retention/overview', gate: 'builder' },
  { method: 'GET', path: '/maintenance/retention/sessions', gate: 'builder' },
  { method: 'POST', path: '/maintenance/retention/sessions', gate: 'builder', body: {} },
  { method: 'GET', path: `/maintenance/retention/sessions/${ID}`, gate: 'builder' },
  { method: 'POST', path: `/maintenance/retention/sessions/${ID}/pause`, gate: 'builder', body: {} },
  { method: 'POST', path: `/maintenance/retention/sessions/${ID}/resume`, gate: 'builder', body: {} },
  { method: 'POST', path: `/maintenance/retention/sessions/${ID}/cancel`, gate: 'builder', body: {} },
  { method: 'GET', path: '/maintenance/retention/schedules', gate: 'builder' },
  { method: 'POST', path: '/maintenance/retention/schedules/preview', gate: 'builder', body: {} },
  { method: 'POST', path: '/maintenance/retention/schedules', gate: 'builder', body: {} },
  { method: 'PATCH', path: `/maintenance/retention/schedules/${ID}`, gate: 'builder', body: {} },
  { method: 'DELETE', path: `/maintenance/retention/schedules/${ID}`, gate: 'builder' },
  { method: 'POST', path: `/maintenance/retention/schedules/${ID}/run`, gate: 'builder', body: {} },

  // routes/dba.ts
  { method: 'POST', path: '/dba/prune', gate: 'none', body: {} },
  { method: 'POST', path: '/dba/deploy', gate: 'none', body: {} },

  // routes/diagnostics.ts
  { method: 'GET', path: '/diagnostics/jobs/sample-workflow', gate: 'admin' },
  { method: 'GET', path: '/diagnostics/stalled', gate: 'admin' },
  { method: 'GET', path: '/diagnostics/orphaned-signals', gate: 'admin' },

  // routes/controlplane.ts
  { method: 'GET', path: '/controlplane/apps', gate: 'builder' },
  { method: 'GET', path: '/controlplane/rollcall', gate: 'builder' },
  { method: 'POST', path: '/controlplane/throttle', gate: 'builder', body: {} },
  { method: 'GET', path: '/controlplane/streams', gate: 'builder' },
  { method: 'GET', path: '/controlplane/stream-messages', gate: 'builder' },
  { method: 'POST', path: '/controlplane/subscribe', gate: 'builder', body: {} },

  // routes/agents.ts
  { method: 'GET', path: '/agents', gate: 'none' },
  { method: 'POST', path: '/agents', gate: 'builder', body: { id: 'gate-agent' } },
  { method: 'PUT', path: '/agents/gate-agent', gate: 'builder', body: {} },
  { method: 'DELETE', path: '/agents/gate-agent', gate: 'builder' },
  { method: 'POST', path: '/agents/gate-agent/subscriptions', gate: 'builder', body: { topic: 't', reaction_type: 'durable', execute_as: 'x' } },
  { method: 'DELETE', path: `/agents/gate-agent/subscriptions/${ID}`, gate: 'builder' },

  // routes/topics.ts
  { method: 'GET', path: '/topics', gate: 'none' },
  { method: 'POST', path: '/topics', gate: 'builder', body: {} },
  { method: 'PUT', path: '/topics/by-name/app.gate', gate: 'builder', body: {} },
  { method: 'DELETE', path: '/topics/by-name/app.gate', gate: 'builder' },
  { method: 'POST', path: '/topics/by-name/app.gate/publish', gate: 'builder', body: {} },

  // routes/yaml-workflows/*
  { method: 'POST', path: '/yaml-workflows', gate: 'builder', body: {} },
  { method: 'PUT', path: `/yaml-workflows/${ID}`, gate: 'builder', body: {} },
  { method: 'DELETE', path: `/yaml-workflows/${ID}`, gate: 'builder' },
  { method: 'POST', path: `/yaml-workflows/${ID}/deploy`, gate: 'builder', body: {} },
  { method: 'POST', path: `/yaml-workflows/${ID}/activate`, gate: 'builder', body: {} },
  { method: 'POST', path: `/yaml-workflows/${ID}/archive`, gate: 'builder', body: {} },
  { method: 'POST', path: `/yaml-workflows/${ID}/invoke`, gate: 'none', body: {} },
  { method: 'DELETE', path: `/yaml-workflows/${ID}/cron`, gate: 'builder' },

  // routes/file-browser.ts, insight.ts, workflow-sets.ts, namespaces.ts, pipelines.ts, workflows/invocation.ts
  { method: 'POST', path: '/file-browser/signed-url', gate: 'builder', body: { path: 'a', expiresIn: 3600 } },
  { method: 'GET', path: '/file-browser/browse', gate: 'builder' },
  { method: 'GET', path: '/file-browser/metadata/a.txt', gate: 'builder' },
  { method: 'POST', path: '/insight/build-workflow', gate: 'builder', body: {} },
  { method: 'POST', path: '/workflow-sets', gate: 'builder', body: {} },
  { method: 'POST', path: '/namespaces', gate: 'builder', body: {} },
  { method: 'POST', path: `/pipelines/${ID}/interrupt`, gate: 'builder', body: {} },
  { method: 'POST', path: `/workflows/${ID}/terminate`, gate: 'builder', body: {} },
  { method: 'GET', path: `/workflows/${ID}/status`, gate: 'builder' },
  { method: 'GET', path: `/workflows/${ID}/export`, gate: 'builder' },
  // Also open to the person who started the run or it runs as (tests/routes/workflow-read-access.test.ts).
  { method: 'GET', path: `/workflows/${ID}/result`, gate: 'builder' },

  // routes/exports.ts
  { method: 'GET', path: '/workflow-states/jobs?app_id=durable', gate: 'builder' },
  { method: 'GET', path: `/workflow-states/${ID}`, gate: 'builder' },
  { method: 'GET', path: `/workflow-states/${ID}/execution`, gate: 'builder' },
  { method: 'GET', path: `/workflow-states/${ID}/envelopes`, gate: 'builder' },
  { method: 'GET', path: `/workflow-states/${ID}/status`, gate: 'builder' },
  { method: 'GET', path: `/workflow-states/${ID}/state`, gate: 'builder' },

  // routes/mcp.ts
  { method: 'GET', path: '/mcp/servers', gate: 'none' },
  { method: 'POST', path: '/mcp/servers', gate: 'builder', body: {} },
  { method: 'POST', path: '/mcp/servers/test-connection', gate: 'builder', body: {} },
  { method: 'GET', path: `/mcp/servers/${ID}`, gate: 'none' },
  { method: 'PUT', path: `/mcp/servers/${ID}`, gate: 'builder', body: {} },
  { method: 'DELETE', path: `/mcp/servers/${ID}`, gate: 'builder' },
  { method: 'POST', path: `/mcp/servers/${ID}/connect`, gate: 'builder', body: {} },
  { method: 'POST', path: `/mcp/servers/${ID}/disconnect`, gate: 'builder', body: {} },

  // routes/brokers.ts
  { method: 'GET', path: '/brokers', gate: 'roleManager' },
  // The api checks the broker's wakeRoles.
  { method: 'POST', path: '/brokers/feed/wake', gate: 'none', body: {} },
  { method: 'PUT', path: '/brokers/feed/position', gate: 'roleManager', body: { position: { cursor: 'c-1' } } },
];
