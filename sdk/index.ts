import * as tasksApi from '../api/tasks';
import * as escalationsApi from '../api/escalations';
import * as workflowsApi from '../api/workflows';
import * as yamlWorkflowsApi from '../api/yaml-workflows';
import * as usersApi from '../api/users';
import * as meApi from '../api/me';
import * as rolesApi from '../api/roles';
import * as personasApi from '../api/personas';
import * as authApi from '../api/auth';
import * as mcpApi from '../api/mcp';
import * as pipelinesApi from '../api/pipelines';
import * as insightApi from '../api/insight';
import * as settingsApi from '../api/settings';
import * as exportsApi from '../api/exports';
import * as controlplaneApi from '../api/controlplane';
import * as botAccountsApi from '../api/bot-accounts';
import * as workflowSetsApi from '../api/workflow-sets';
import * as dbaApi from '../api/dba';
import * as namespacesApi from '../api/namespaces';
import * as maintenanceApi from '../api/maintenance';
import * as retentionApi from '../api/retention';
import * as brokersApi from '../api/brokers';
import * as filesApi from '../api/files';
import * as knowledgeApi from '../api/knowledge';
import * as agentsApi from '../api/agents';
import * as agentSubsApi from '../api/agent-subscriptions';
import * as identifiersApi from '../api/identifiers';
import { eventRegistry } from '../lib/events';
import { CallbackEventAdapter } from '../lib/events/callback';
import type { LTApiAuth, LTApiResult } from '../types/sdk';
import type { RetentionSchedulePatch, RetentionSessionCommand } from '../types/retention';
import type { LTEvent, LTEventType } from '../types/events';

/**
 * Options for createClient.
 */
export interface LTClientOptions {
  /** Default auth context bound to every API call. Override per-call if needed. */
  auth?: LTApiAuth;
}

/** Bind auth context to a function that expects it as the last argument. */
function bindAuth<TInput, TResult>(
  fn: (input: TInput, auth: LTApiAuth) => Promise<LTApiResult<TResult>>,
  defaultAuth: LTApiAuth | undefined,
): (input: TInput, auth?: LTApiAuth) => Promise<LTApiResult<TResult>> {
  return (input: TInput, auth?: LTApiAuth) => {
    const resolvedAuth = auth ?? defaultAuth;
    if (!resolvedAuth) {
      return Promise.resolve({ status: 401, error: 'Auth context required' } as LTApiResult<TResult>);
    }
    return fn(input, resolvedAuth);
  };
}

/** Bind optional auth context — passes undefined if not available. */
function bindOptionalAuth<TInput, TResult>(
  fn: (input: TInput, auth?: LTApiAuth) => Promise<LTApiResult<TResult>>,
  defaultAuth: LTApiAuth | undefined,
): (input: TInput, auth?: LTApiAuth) => Promise<LTApiResult<TResult>> {
  return (input: TInput, auth?: LTApiAuth) => fn(input, auth ?? defaultAuth);
}

/**
 * Create a Long Tail SDK client for direct in-process API calls.
 *
 * All operations go through the same API layer as HTTP routes —
 * same validation, same RBAC, same event publishing — without
 * HTTP transport overhead.
 *
 * ```typescript
 * import { createClient } from '@hotmeshio/long-tail/sdk';
 *
 * const lt = createClient({ auth: { userId: 'system' } });
 *
 * const result = await lt.escalations.claim({ id: 'esc_123', durationMinutes: 30 });
 * // { status: 200, data: { escalation: {...}, isExtension: false } }
 *
 * lt.events.on('escalation.claimed', (event) => {
 *   console.log('claimed:', event.escalationId);
 * });
 * ```
 */
export function createClient(options: LTClientOptions = {}) {
  const auth = options.auth;

  // Get or create the CallbackEventAdapter singleton
  let callbackAdapter = eventRegistry.getAdapter(CallbackEventAdapter);
  if (!callbackAdapter) {
    callbackAdapter = new CallbackEventAdapter();
    eventRegistry.register(callbackAdapter);
    callbackAdapter.connect();
  }

  return {
    // ── Tasks ──────────────────────────────────────────────────────────────
    tasks: {
      create: bindAuth(tasksApi.createTask, auth),
      list: tasksApi.listTasks,
      get: tasksApi.getTask,
      listProcesses: tasksApi.listProcesses,
      getProcess: tasksApi.getProcess,
      getProcessStats: tasksApi.getProcessStats,
    },

    // ── Escalations ────────────────────────────────────────────────────────
    escalations: {
      create: bindAuth(escalationsApi.createEscalation, auth),
      list: bindAuth(escalationsApi.listEscalations, auth),
      listAvailable: bindAuth(escalationsApi.listAvailableEscalations, auth),
      listTypes: escalationsApi.listDistinctTypes,
      listFacetKeys: bindAuth(escalationsApi.listFacetKeys, auth),
      getStats: bindAuth(escalationsApi.getEscalationStats, auth),
      getStationMetrics: bindAuth(escalationsApi.getStationMetrics, auth),
      get: bindAuth(escalationsApi.getEscalation, auth),
      // The escalation a workflow on a durable provider (Temporal, DBOS) waits on.
      openWait: bindAuth(escalationsApi.openDurableWait, auth),
      getLookups: bindAuth(escalationsApi.getEscalationLookups, auth),
      getFiles: bindAuth(escalationsApi.getEscalationFiles, auth),
      getByWorkflowId: escalationsApi.getEscalationsByWorkflowId,
      escalate: bindAuth(escalationsApi.escalateToRole, auth),
      claim: bindAuth(escalationsApi.claimEscalation, auth),
      release: bindAuth(escalationsApi.releaseEscalation, auth),
      bind: bindAuth(escalationsApi.bindEscalations, auth),
      resolve: bindAuth(escalationsApi.resolveEscalation, auth),
      resolveBySignalKey: bindAuth(escalationsApi.resolveBySignalKey, auth),
      resolveByIds: bindAuth(escalationsApi.resolveByIds, auth),
      resolveAllOrNone: bindAuth(escalationsApi.resolveAllOrNone, auth),
      releaseExpired: escalationsApi.releaseExpiredClaims,
      updatePriority: bindAuth(escalationsApi.updatePriority, auth),
      bulkClaim: bindAuth(escalationsApi.bulkClaim, auth),
      bulkAssign: bindAuth(escalationsApi.bulkAssign, auth),
      bulkUnassign: bindAuth(escalationsApi.bulkUnassign, auth),
      bulkEscalate: bindAuth(escalationsApi.bulkEscalate, auth),
      bulkTriage: bindAuth(escalationsApi.bulkTriage, auth),
      cancel: bindAuth(escalationsApi.cancelSingleEscalation, auth),
      bulkCancel: bindAuth(escalationsApi.bulkCancel, auth),
      findByMetadata: bindAuth(escalationsApi.findByMetadata, auth),
      claimByMetadata: bindAuth(escalationsApi.claimByMetadata, auth),
      resolveByMetadata: bindAuth(escalationsApi.resolveByMetadata, auth),
      resolveBatchItem: bindAuth(escalationsApi.resolveBatchItem, auth),
      resolveBatchItemBySignalKey: bindAuth(escalationsApi.resolveBatchItemBySignalKey, auth),
      resolveBatchItemByMetadata: bindAuth(escalationsApi.resolveBatchItemByMetadata, auth),
      flagBatchItem: bindAuth(escalationsApi.flagBatchItem, auth),
      unflagBatchItem: bindAuth(escalationsApi.unflagBatchItem, auth),
      runRosterAction: bindAuth(escalationsApi.runRosterAction, auth),
      // Open accumulation: add and remove held items, read the ordered collection.
      accumulate: bindAuth(escalationsApi.accumulateItem, auth),
      accumulateBySignalKey: bindAuth(escalationsApi.accumulateItemBySignalKey, auth),
      accumulateByMetadata: bindAuth(escalationsApi.accumulateItemByMetadata, auth),
      removeItem: bindAuth(escalationsApi.removeItem, auth),
      removeItemBySignalKey: bindAuth(escalationsApi.removeItemBySignalKey, auth),
      removeItemByMetadata: bindAuth(escalationsApi.removeItemByMetadata, auth),
      getItems: bindAuth(escalationsApi.getEscalationItems, auth),
      getItemsBySignalKey: bindAuth(escalationsApi.getEscalationItemsBySignalKey, auth),
      // Faceted-routing surface (pond search + batch claim), RBAC-scoped to the caller's role.
      searchByFacets: bindAuth(escalationsApi.searchByFacets, auth),
      claimGroups: bindAuth(escalationsApi.claimGroups, auth),
      claimByFacets: bindAuth(escalationsApi.claimByFacets, auth),
      // Analytics surface (grouped membership/dwell + per-entity timeline), read_all-gated.
      aggregateByFacets: bindAuth(escalationsApi.aggregateByFacets, auth),
      timelineByFacet: bindAuth(escalationsApi.timelineByFacet, auth),
      getRelated: bindAuth(escalationsApi.getRelatedAggregates, auth),
      getRelatedRows: bindAuth(escalationsApi.getRelatedRows, auth),
    },

    // ── Workflows ──────────────────────────────────────────────────────────
    workflows: {
      invoke: bindAuth(workflowsApi.invokeWorkflow, auth),
      getStatus: workflowsApi.getWorkflowStatus,
      getEnvelopes: exportsApi.getWorkflowEnvelopes,
      getResult: workflowsApi.getWorkflowResult,
      terminate: workflowsApi.terminateWorkflow,
      export: workflowsApi.exportWorkflow,
      listWorkers: workflowsApi.listWorkers,
      listDiscovered: workflowsApi.listDiscoveredWorkflows,
      getCronStatus: workflowsApi.getCronStatus,
      listConfigs: workflowsApi.listWorkflowConfigs,
      getConfig: workflowsApi.getWorkflowConfig,
      upsertConfig: workflowsApi.upsertWorkflowConfig,
      deleteConfig: workflowsApi.deleteWorkflowConfig,
    },

    // ── YAML Workflows ─────────────────────────────────────────────────────
    yamlWorkflows: {
      list: yamlWorkflowsApi.listYamlWorkflows,
      create: yamlWorkflowsApi.createYamlWorkflow,
      createDirect: yamlWorkflowsApi.createYamlWorkflowDirect,
      getAppIds: yamlWorkflowsApi.getAppIds,
      get: yamlWorkflowsApi.getYamlWorkflow,
      update: yamlWorkflowsApi.updateYamlWorkflow,
      regenerate: yamlWorkflowsApi.regenerateYamlWorkflow,
      delete: yamlWorkflowsApi.deleteYamlWorkflow,
      deploy: yamlWorkflowsApi.deployYamlWorkflow,
      activate: yamlWorkflowsApi.activateYamlWorkflow,
      invoke: bindOptionalAuth(yamlWorkflowsApi.invokeYamlWorkflow, auth),
      archive: yamlWorkflowsApi.archiveYamlWorkflow,
      getVersionHistory: yamlWorkflowsApi.getVersionHistory,
      getVersionSnapshot: yamlWorkflowsApi.getVersionSnapshot,
      getYamlContent: yamlWorkflowsApi.getYamlContent,
      setCronSchedule: yamlWorkflowsApi.setCronSchedule,
      clearCronSchedule: yamlWorkflowsApi.clearCronSchedule,
      getCronStatus: yamlWorkflowsApi.getCronStatus,
    },

    // ── Users ──────────────────────────────────────────────────────────────
    users: {
      list: usersApi.listUsers,
      get: usersApi.getUser,
      create: usersApi.createUser,
      update: usersApi.updateUser,
      patchProperties: usersApi.patchUserProperties,
      getSystemPropertyKeys: usersApi.getSystemPropertyKeys,
      delete: usersApi.deleteUser,
      getRoles: usersApi.getUserRoles,
      addRole: usersApi.addUserRole,
      removeRole: usersApi.removeUserRole,
    },

    // ── Me — the authenticated caller (preferences, presentation state) ────
    me: {
      getPreferences: (callAuth?: LTApiAuth) => {
        const resolved = callAuth ?? auth;
        if (!resolved) return Promise.resolve({ status: 401, error: 'Auth context required' } as LTApiResult);
        return meApi.getMyPreferences(resolved);
      },
      patchPreferences: bindAuth(meApi.patchMyPreferences, auth),
    },

    // ── Roles ──────────────────────────────────────────────────────────────
    roles: {
      list: rolesApi.listRoles,
      listWithDetails: rolesApi.listRolesWithDetails,
      create: rolesApi.createRole,
      update: rolesApi.updateRole,
      delete: rolesApi.deleteRole,
      getSchema: rolesApi.getRoleSchema,
      listSchemaVersions: rolesApi.listRoleSchemaVersions,
      getEscalationChains: rolesApi.getEscalationChains,
      addEscalationChain: rolesApi.addEscalationChain,
      removeEscalationChain: rolesApi.removeEscalationChain,
      getEscalationTargets: rolesApi.getEscalationTargets,
      replaceEscalationTargets: rolesApi.replaceEscalationTargets,
    },

    // ── Personas — role bundles with per-role relationship scope ───────────
    personas: {
      list: personasApi.listPersonas,
      get: personasApi.getPersona,
      create: personasApi.createPersona,
      update: personasApi.updatePersona,
      delete: personasApi.deletePersona,
      linkRole: personasApi.linkPersonaRole,
      unlinkRole: personasApi.unlinkPersonaRole,
      assign: personasApi.assignPersona,
      unassign: personasApi.unassignPersona,
      forUser: personasApi.getUserPersonas,
      /** Declarative, idempotent seed — the static-config twin of the API surface. */
      seed: (personas: Parameters<typeof personasApi.seedPersonas>[0]['personas']) =>
        personasApi.seedPersonas({ personas }),
    },

    // ── Auth ───────────────────────────────────────────────────────────────
    auth: {
      login: authApi.login,
    },

    // ── MCP ────────────────────────────────────────────────────────────────
    mcp: {
      listServers: mcpApi.listMcpServers,
      createServer: mcpApi.createMcpServer,
      testConnection: mcpApi.testConnection,
      getServer: mcpApi.getMcpServer,
      updateServer: mcpApi.updateMcpServer,
      deleteServer: mcpApi.deleteMcpServer,
      connectServer: mcpApi.connectMcpServer,
      disconnectServer: mcpApi.disconnectMcpServer,
      getCredentialStatus: bindAuth(mcpApi.getCredentialStatus, auth),
      listTools: mcpApi.listMcpServerTools,
      callTool: bindOptionalAuth(mcpApi.callMcpTool, auth),
    },

    // ── Pipelines ──────────────────────────────────────────────────────────
    pipelines: {
      listEntities: pipelinesApi.listEntities,
      listJobs: pipelinesApi.listJobs,
      getExecution: pipelinesApi.getJobExecution,
      interrupt: pipelinesApi.interruptJob,
    },
    /** @deprecated Use `pipelines` */
    mcpRuns: {
      listEntities: pipelinesApi.listEntities,
      listJobs: pipelinesApi.listJobs,
      getExecution: pipelinesApi.getJobExecution,
    },

    // ── Insight ────────────────────────────────────────────────────────────
    insight: {
      mcpQuery: bindOptionalAuth(insightApi.mcpQuery, auth),
      buildWorkflow: bindOptionalAuth(insightApi.buildWorkflow, auth),
      refineWorkflow: bindOptionalAuth(insightApi.refineWorkflow, auth),
      describeWorkflow: insightApi.describeWorkflow,
    },

    // ── Settings ───────────────────────────────────────────────────────────
    settings: {
      get: settingsApi.getSettings,
    },

    // ── Exports ────────────────────────────────────────────────────────────
    exports: {
      listJobs: exportsApi.listJobs,
      exportState: exportsApi.exportWorkflowState,
      exportExecution: exportsApi.exportWorkflowExecution,
      getStatus: exportsApi.getWorkflowStatus,
      getState: exportsApi.getWorkflowState,
    },

    // ── Control Plane ──────────────────────────────────────────────────────
    controlplane: {
      listApps: controlplaneApi.listApps,
      rollCall: controlplaneApi.rollCall,
      throttle: controlplaneApi.applyThrottle,
      getStreamStats: controlplaneApi.getStreamStats,
      listStreamMessages: controlplaneApi.listStreamMessages,
      subscribe: controlplaneApi.subscribeMesh,
    },

    // ── Bot Accounts ───────────────────────────────────────────────────────
    botAccounts: {
      list: botAccountsApi.listBots,
      get: botAccountsApi.getBot,
      create: bindOptionalAuth(botAccountsApi.createBot, auth),
      update: botAccountsApi.updateBot,
      delete: botAccountsApi.deleteBot,
      getRoles: botAccountsApi.getBotRoles,
      addRole: botAccountsApi.addBotRole,
      removeRole: botAccountsApi.removeBotRole,
      listKeys: botAccountsApi.listBotKeys,
      createKey: botAccountsApi.createBotKey,
      revokeKey: botAccountsApi.revokeBotKey,
    },

    // ── Workflow Sets ──────────────────────────────────────────────────────
    workflowSets: {
      create: bindOptionalAuth(workflowSetsApi.createWorkflowSet, auth),
      list: workflowSetsApi.listWorkflowSets,
      get: workflowSetsApi.getWorkflowSet,
      updatePlan: workflowSetsApi.updateWorkflowSetPlanApi,
      build: workflowSetsApi.buildWorkflowSet,
      deploy: workflowSetsApi.deployWorkflowSet,
    },

    // ── DBA ────────────────────────────────────────────────────────────────
    /** @deprecated Use `retention`: a reviewed, confirmed, paced cleanup. */
    dba: {
      /** @deprecated Use `retention.createPlan` then `retention.startSession`. */
      prune: dbaApi.prune,
      /** @deprecated Guided retention needs no deployed function. */
      deploy: dbaApi.deploy,
    },

    // ── Retention ──────────────────────────────────────────────────────────
    brokers: {
      list: brokersApi.listBrokers,
      /** Ask the container that runs a broker for a pass soon. */
      wake: bindAuth(brokersApi.wakeBroker, auth),
      /** Replace a broker's position; null clears it. */
      setPosition: bindAuth(brokersApi.setBrokerPosition, auth),
      /** One pass on this container, which must hold the broker lock. For tests. */
      runPass: bindAuth(brokersApi.runBrokerPass, auth),
    },

    retention: {
      getPolicy: retentionApi.getRetentionPolicy,
      getOverview: retentionApi.getRetentionOverview,
      createPlan: bindAuth(retentionApi.createRetentionPlan, auth),
      startSession: bindAuth(retentionApi.startRetentionSession, auth),
      listSessions: retentionApi.listRetentionSessions,
      getSession: retentionApi.getRetentionSession,
      commandSession: (id: string, command: RetentionSessionCommand, callAuth?: LTApiAuth) => {
        const resolved = callAuth ?? auth;
        if (!resolved) return Promise.resolve({ status: 401, error: 'Auth context required' } as LTApiResult);
        return retentionApi.commandRetentionSession(id, command, resolved);
      },
      listSchedules: retentionApi.listRetentionSchedules,
      previewSchedule: retentionApi.previewRetentionSchedule,
      createSchedule: bindAuth(retentionApi.createRetentionSchedule, auth),
      updateSchedule: (id: string, patch: RetentionSchedulePatch, callAuth?: LTApiAuth) => {
        const resolved = callAuth ?? auth;
        if (!resolved) return Promise.resolve({ status: 401, error: 'Auth context required' } as LTApiResult);
        return retentionApi.updateRetentionSchedule(id, patch, resolved);
      },
      deleteSchedule: bindAuth(retentionApi.deleteRetentionSchedule, auth),
      runSchedule: bindAuth(retentionApi.runRetentionSchedule, auth),
    },

    // ── Namespaces ─────────────────────────────────────────────────────────
    namespaces: {
      list: namespacesApi.listNamespaces,
      register: namespacesApi.registerNamespace,
    },

    // ── Maintenance ────────────────────────────────────────────────────────
    maintenance: {
      getConfig: maintenanceApi.getMaintenanceConfig,
      /** @deprecated Set the maintenance schedule in the start config; clean up with `retention`. */
      updateConfig: maintenanceApi.updateMaintenanceConfig,
    },

    // ── Files ──────────────────────────────────────────────────────────────
    files: {
      browse: filesApi.browseFiles,
      getMetadata: filesApi.getFileMetadata,
      delete: filesApi.deleteFile,
      generateSignedUrl: filesApi.generateSignedUrl,
      upload: filesApi.uploadFile,
    },

    // ── Knowledge ─────────────────────────────────────────────────────────
    knowledge: {
      listDomains: knowledgeApi.listDomains,
      listEntries: knowledgeApi.listEntries,
      getEntry: knowledgeApi.getEntry,
      getEntryVersion: knowledgeApi.getEntryVersion,
      listEntryVersions: knowledgeApi.listEntryVersions,
      storeEntry: knowledgeApi.storeEntry,
      setField: knowledgeApi.setField,
      removeField: knowledgeApi.removeField,
      deleteEntry: knowledgeApi.deleteEntry,
    },

    // ── Identifier bindings ─────────────────────────────────────────────────
    identifiers: {
      listBindings: identifiersApi.listIdentifierBindings,
      bind: bindAuth(identifiersApi.bindIdentifier, auth),
      rebind: bindAuth(identifiersApi.rebindIdentifier, auth),
      retire: bindAuth(identifiersApi.retireIdentifierBinding, auth),
    },

    // ── Agents ──────────────────────────────────────────────────────────────
    agents: {
      list: (input?: Parameters<typeof agentsApi.listAgents>[0]) => agentsApi.listAgents(input ?? {}),
      get: agentsApi.getAgent,
      create: (input: Parameters<typeof agentsApi.createAgent>[0]) => agentsApi.createAgent(input, auth),
      update: agentsApi.updateAgent,
      delete: agentsApi.deleteAgent,
      listSubscriptions: agentSubsApi.listSubscriptions,
      createSubscription: agentSubsApi.createSubscription,
      updateSubscription: agentSubsApi.updateSubscription,
      deleteSubscription: agentSubsApi.deleteSubscription,
    },

    // ── Events ─────────────────────────────────────────────────────────────
    events: {
      /**
       * Subscribe to Long Tail events.
       *
       * Supports exact types (`'task.created'`), category wildcards (`'task.*'`),
       * and global wildcard (`'*'`).
       *
       * Returns an unsubscribe function.
       *
       * ```typescript
       * const unsub = lt.events.on('escalation.claimed', (event) => {
       *   console.log('claimed:', event.escalationId);
       * });
       * // Later: unsub();
       * ```
       */
      on: (
        pattern: LTEventType | '*' | (string & {}),
        callback: (event: LTEvent) => void,
      ): (() => void) => {
        return callbackAdapter!.on(pattern, callback);
      },
    },
  };
}

/** The return type of createClient(). */
export type LTClient = ReturnType<typeof createClient>;

// ── Canonical error shapes ──────────────────────────────────────────────
// A 422 from any resolve surface carries the full LTValidationErrorBody in
// `result.data` with `result.code === LT_ERROR_CODES.SCHEMA_VALIDATION`.
// `isValidationErrorBody(result.data)` narrows it for typed handling.
export {
  LT_ERROR_CODES,
  isValidationErrorBody,
} from '../types/validation';
export type {
  LTErrorCode,
  LTFieldViolation,
  LTValidationErrorBody,
} from '../types/validation';
export type { LTApiAuth, LTApiResult } from '../types/sdk';

// ── Typed resolution parsing ────────────────────────────────────────────
// Workflow/activity code declares its payload shape as a zod schema and
// parses resolutions through it — typed values with runtime assurance.
export { parseResolverPayload, ResolverPayloadTypeError } from '../lib/typed-resolution';
