/**
 * Escalation tools — mirrors routes/escalations/
 *
 * A call that arrived at `/mcp` runs as its caller, so the escalation RBAC in
 * api/ applies to them exactly as it does over REST. Internal calls from
 * workflows and agents run as the `lt-system` bot.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import * as escalationService from '../../../services/escalation';
import * as escalationApi from '../../../api/escalations';
import * as escalationMetaApi from '../../../api/escalations/metadata';
import * as escalationBulkApi from '../../../api/escalations/bulk';
import { callerAuth, externalCaller, type ToolCallExtra } from '../caller-auth';
import { checkBulkPermission } from '../../../api/escalations/helpers';
import {
  findEscalationsSchema,
  getEscalationSchema,
  getEscalationsByWorkflowSchema,
  getEscalationStatsSchema,
  claimEscalationSchema,
  releaseEscalationSchema,
  resolveEscalationSchema,
  cancelEscalationSchema,
  bulkCancelSchema,
  escalateEscalationSchema,
  resolveBySignalKeySchema,
  releaseExpiredClaimsSchema,
  bulkTriageSchema,
  findByMetadataSchema,
  claimByMetadataSchema,
  resolveByMetadataSchema,
  bulkClaimSchema,
  bulkAssignSchema,
  bulkUnassignSchema,
  bulkEscalateSchema,
  updatePrioritySchema,
  resolveByIdsSchema,
  searchByFacetsSchema,
  claimGroupsSchema,
  claimByFacetsSchema,
  aggregateByFacetsSchema,
  timelineByFacetSchema,
  accumulateItemSchema,
  removeItemSchema,
  getEscalationItemsSchema,
} from './schemas';

/** Project the full escalation record to the MCP-facing shape, including metadata. */
function projectEscalation(e: any) {
  return {
    id: e.id,
    type: e.type,
    subtype: e.subtype,
    role: e.role,
    priority: e.priority,
    status: e.status,
    description: e.description,
    workflow_id: e.workflow_id,
    workflow_type: e.workflow_type,
    assigned_to: e.assigned_to,
    assigned_until: e.assigned_until,
    signal_key: e.signal_key,
    metadata: e.metadata,
    created_at: e.created_at,
    updated_at: e.updated_at,
  };
}

export function registerEscalationTools(server: McpServer): void {

  // ── Read-only ───────────────────────────────────────────────────────────────

  // mirrors GET /api/escalations
  (server as any).registerTool(
    'find_escalations',
    {
      title: 'Find Escalations',
      description:
        'Search escalations with optional filters (status, role, type, subtype, ' +
        'assigned_to, priority), correlation-id `search`, and sorting. `search` is an ' +
        'exact-match lookup by escalation id, workflow id, or origin id (order/ticket) — ' +
        'index-served over the full result set. To match a value INSIDE metadata ' +
        '(e.g. an order id), use the FACETED metadata query — `facets` (metadata @> containment), ' +
        '`block` (exclusion), `range` (numeric), `exists` (key present), `roles`, `available`, and ' +
        '`orderBy` (incl. metadata.<key>) — all role-scoped, GIN-served, and status-agnostic ' +
        '(no status filter required). Returns full records including metadata, workflow linkage, ' +
        'assignment, and signal_key.',
      inputSchema: findEscalationsSchema,
    },
    async (args: z.infer<typeof findEscalationsSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.listEscalations(
        {
          status: args.status,
          role: args.role,
          type: args.type,
          subtype: args.subtype,
          assigned_to: args.assigned_to,
          search: args.search,
          priority: args.priority,
          limit: args.limit,
          offset: args.offset,
          sort_by: args.sort_by,
          order: args.order,
          // Faceted metadata query (composes with role-scope in SQL).
          roles: args.roles,
          facets: args.facets,
          block: args.block,
          range: args.range,
          exists: args.exists,
          available: args.available,
          orderBy: args.orderBy,
        },
        await callerAuth(extra),
      );
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      const { escalations, total } = result.data as { escalations: any[]; total: number };
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            total,
            count: escalations.length,
            escalations: escalations.map(projectEscalation),
          }),
        }],
      };
    },
  );

  // mirrors GET /api/escalations/:id
  (server as any).registerTool(
    'get_escalation',
    {
      title: 'Get Escalation',
      description:
        'Get a single escalation by ID — the full record including metadata, envelope ' +
        'linkage, resolver/escalation payloads, signal_key, and assignment state.',
      inputSchema: getEscalationSchema,
    },
    async (args: z.infer<typeof getEscalationSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.getEscalation({ id: args.id }, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors GET /api/escalations/by-workflow/:workflowId
  (server as any).registerTool(
    'get_escalations_by_workflow',
    {
      title: 'Get Escalations by Workflow',
      description:
        'List all escalations linked to a specific workflow ID, newest first. Returns ' +
        'full records including metadata.',
      inputSchema: getEscalationsByWorkflowSchema,
    },
    async (args: z.infer<typeof getEscalationsByWorkflowSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.getEscalationsByWorkflowId({ workflowId: args.workflow_id }, externalCaller(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors GET /api/escalations/stats
  (server as any).registerTool(
    'get_escalation_stats',
    {
      title: 'Get Escalation Stats',
      description:
        'Aggregated escalation statistics: pending, claimed, created, ' +
        'resolved counts with breakdown by role and type.',
      inputSchema: getEscalationStatsSchema,
    },
    async (args: z.infer<typeof getEscalationStatsSchema>, extra?: ToolCallExtra) => {
      const caller = externalCaller(extra);
      if (caller) {
        const result = await escalationApi.getEscalationStats({ period: args.period }, caller);
        if (result.error) {
          return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
        }
        return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
      }
      const stats = await escalationService.getEscalationStats(undefined, args.period);
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(stats) }],
      };
    },
  );

  // mirrors GET /api/escalations/by-metadata
  (server as any).registerTool(
    'find_by_metadata',
    {
      title: 'Find by Metadata',
      description:
        'Find escalations by a metadata key-value pair (e.g. a correlation key written ' +
        'into metadata when the escalation was raised).',
      inputSchema: findByMetadataSchema,
    },
    async (args: z.infer<typeof findByMetadataSchema>, extra?: ToolCallExtra) => {
      const result = await escalationMetaApi.findByMetadata(args, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // ── Read-write ────────────────────────────────────────────────────────────────

  // mirrors POST /api/escalations/:id/claim
  (server as any).registerTool(
    'claim_escalation',
    {
      title: 'Claim Escalation',
      description:
        'Claim an escalation for a time-boxed lock. The escalation is ' +
        'reserved so no one else picks it up. If the claim expires, ' +
        'the escalation returns to the queue.',
      inputSchema: claimEscalationSchema,
    },
    async (args: z.infer<typeof claimEscalationSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.claimEscalation(
        { id: args.id, durationMinutes: args.duration_minutes, metadata: args.metadata },
        await callerAuth(extra),
      );
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/:id/release
  (server as any).registerTool(
    'release_escalation',
    {
      title: 'Release Escalation',
      description:
        'Release a claimed escalation back to the available pool. Reverses a ' +
        'claim_escalation so another holder can pick it up. Pass reading to hand ' +
        'the row back with what you found; it stays on the row for the next holder.',
      inputSchema: releaseEscalationSchema,
    },
    async (args: z.infer<typeof releaseEscalationSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.releaseEscalation({ id: args.id, reading: args.reading }, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/:id/resolve
  (server as any).registerTool(
    'resolve_escalation',
    {
      title: 'Resolve Escalation',
      description:
        'Resolve a pending escalation with a human-provided payload. Routes by escalation ' +
        'shape: efficient (signal_key) escalations resume the waiting workflow in place; ' +
        'legacy paths signal via routing metadata or re-run the original workflow. ' +
        'Password fields in the payload are replaced with ephemeral tokens.',
      inputSchema: resolveEscalationSchema,
    },
    async (args: z.infer<typeof resolveEscalationSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.resolveEscalation(
        { id: args.id, resolverPayload: args.resolverPayload, metadata: args.metadata },
        await callerAuth(extra),
      );
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/:id/accumulate
  (server as any).registerTool(
    'accumulate_item',
    {
      title: 'Accumulate Item',
      description:
        'Add ONE item to an open accumulator escalation. Interim adds answer outcome "accepted" with the ' +
        'count held and remaining slots; the add that reaches max completes the row and wakes the waiting ' +
        'workflow with the ordered collection. A reciprocal row is written in the same statement, both or neither. ' +
        'initiatedBy credits the person the add is for.',
      inputSchema: accumulateItemSchema,
    },
    async (args: z.infer<typeof accumulateItemSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.accumulateItem(
        {
          id: args.id, itemKey: args.itemKey, payload: args.payload, metadata: args.metadata,
          reciprocal: args.reciprocal, initiatedBy: args.initiatedBy,
        },
        await callerAuth(extra),
      );
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error, ...(result.data ?? {}) }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/:id/remove-item
  (server as any).registerTool(
    'remove_item',
    {
      title: 'Remove Item',
      description:
        'Remove ONE held item from a pending open accumulator escalation. The row stays pending and the ' +
        'waiting workflow is never woken. initiatedBy credits the person the removal is for.',
      inputSchema: removeItemSchema,
    },
    async (args: z.infer<typeof removeItemSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.removeItem(
        { id: args.id, itemKey: args.itemKey, reciprocal: args.reciprocal, initiatedBy: args.initiatedBy },
        await callerAuth(extra),
      );
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error, ...(result.data ?? {}) }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors GET /api/escalations/:id/items
  (server as any).registerTool(
    'get_escalation_items',
    {
      title: 'Get Escalation Items',
      description: 'The held items of an accumulator or batch escalation in arrival order, with the count and max.',
      inputSchema: getEscalationItemsSchema,
    },
    async (args: z.infer<typeof getEscalationItemsSchema>, extra?: ToolCallExtra) => {
      if (!args.id && !args.signalKey) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: 'id or signalKey is required' }) }], isError: true };
      }
      const result = args.id
        ? await escalationApi.getEscalationItems({ id: args.id }, await callerAuth(extra))
        : await escalationApi.getEscalationItemsBySignalKey({ signalKey: args.signalKey! }, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/resolve-by-signal-key
  (server as any).registerTool(
    'resolve_by_signal_key',
    {
      title: 'Resolve by Signal Key',
      description:
        'Resolve an efficient (atomic) escalation directly by its signal_key and resume the ' +
        'waiting workflow in place. For callers that know the deterministic signal id and want ' +
        'to skip the id lookup.',
      inputSchema: resolveBySignalKeySchema,
    },
    async (args: z.infer<typeof resolveBySignalKeySchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.resolveBySignalKey(
        { signalKey: args.signalKey, resolverPayload: args.resolverPayload, metadata: args.metadata },
        await callerAuth(extra),
      );
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/resolve-by-ids
  (server as any).registerTool(
    'resolve_by_ids',
    {
      title: 'Resolve by IDs',
      description:
        'Resolve a SET of escalations by id in one guarded statement. RBAC-scoped: ' +
        'callers may only resolve rows whose role they hold. For bookkeeping rows woken ' +
        'collectively (no per-row signal delivery).',
      inputSchema: resolveByIdsSchema,
    },
    async (args: z.infer<typeof resolveByIdsSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.resolveByIds(
        { ids: args.ids, resolverPayload: args.resolverPayload, metadata: args.metadata },
        await callerAuth(extra),
      );
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/search-by-facets
  (server as any).registerTool(
    'search_by_facets',
    {
      title: 'Search by Facets',
      description:
        'Faceted search over a pond, scoped to the caller\'s role. Filter by status, ' +
        'availability, and metadata facets; sort by columns; page with limit/offset.',
      inputSchema: searchByFacetsSchema,
    },
    async (args: z.infer<typeof searchByFacetsSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.searchByFacets(args as any, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/aggregate-by-facets
  (server as any).registerTool(
    'aggregate_by_facets',
    {
      title: 'Aggregate by Facets',
      description:
        'Grouped analytics over the escalation intervals. Every escalation is one open ' +
        'interval [created_at, ended_at); this tool reads it three ways: membership (rows or, ' +
        'with distinctBy, distinct entities open at an instant — a past asOf reconstructs the ' +
        'live set then), dwell (open-seconds per group within a half-open [from,to) window), and ' +
        'resolved (rows resolved within a window, optionally per day/week/month bucket: trends ' +
        'such as weekly review outcomes by extractor; needs a role scope). ' +
        'Group by role/subtype/status columns plus metadata facet keys; optional states[] label ' +
        'each group. One call replaces N per-filter count round-trips. The filter takes the WHAT ' +
        'fields only — status/available/jeopardy are rejected (liveness derives from the measure).',
      inputSchema: aggregateByFacetsSchema,
    },
    async (args: z.infer<typeof aggregateByFacetsSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.aggregateByFacets(args as any, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/timeline-by-facet
  (server as any).registerTool(
    'timeline_by_facet',
    {
      title: 'Timeline by Facet',
      description:
        'One entity\'s ordered interval sequence — every escalation the entity facet ' +
        '(e.g. a machine id) appeared in, as [startedAt, endedAt) spans with durations, in ' +
        'created_at order. Open intervals report endedAt: null. Gaps between consecutive ' +
        'intervals are untracked time and are preserved, not filled. The entity facet value ' +
        'must be stored as a JSON string (GIN containment match).',
      inputSchema: timelineByFacetSchema,
    },
    async (args: z.infer<typeof timelineByFacetSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.timelineByFacet(args as any, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/claim-groups
  (server as any).registerTool(
    'claim_groups',
    {
      title: 'Claim Groups',
      description:
        'Batch-claim complete origin groups (orders) in priority order over a pond, ' +
        'assigned to the calling principal. RBAC-scoped to the pond role.',
      inputSchema: claimGroupsSchema,
    },
    async (args: z.infer<typeof claimGroupsSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.claimGroups(
        { query: args.query as any, limit: args.limit, durationMinutes: args.durationMinutes, sizeFacet: args.sizeFacet },
        await callerAuth(extra),
      );
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/claim-by-facets
  (server as any).registerTool(
    'claim_by_facets',
    {
      title: 'Claim by Facets',
      description:
        'Batch-claim individual rows matching a facet query (FOR UPDATE SKIP LOCKED), ' +
        'assigned to the calling principal. With allOrNone, commits only the full set. ' +
        'RBAC-scoped to the pond role.',
      inputSchema: claimByFacetsSchema,
    },
    async (args: z.infer<typeof claimByFacetsSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.claimByFacets(
        { query: args.query as any, limit: args.limit, durationMinutes: args.durationMinutes, allOrNone: args.allOrNone },
        await callerAuth(extra),
      );
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors PATCH /api/escalations/:id/escalate
  (server as any).registerTool(
    'escalate_escalation',
    {
      title: 'Escalate Escalation',
      description:
        'Route a pending escalation to a different role (per the escalation chain). The new ' +
        'role becomes responsible for resolving it.',
      inputSchema: escalateEscalationSchema,
    },
    async (args: z.infer<typeof escalateEscalationSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.escalateToRole(
        { id: args.id, targetRole: args.targetRole },
        await callerAuth(extra),
      );
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/:id/cancel
  (server as any).registerTool(
    'cancel_escalation',
    {
      title: 'Cancel Escalation',
      description:
        'Permanently cancel a pending escalation — used when the tied workflow has ' +
        'terminated and can never receive the resolution signal. Preserved for audit.',
      inputSchema: cancelEscalationSchema,
    },
    async (args: z.infer<typeof cancelEscalationSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.cancelSingleEscalation({ id: args.id }, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/release-expired
  (server as any).registerTool(
    'release_expired_claims',
    {
      title: 'Release Expired Claims',
      description:
        'Release all escalation claims that exceeded their lock duration. ' +
        'Expired escalations return to the available queue.',
      inputSchema: releaseExpiredClaimsSchema,
    },
    async (_args: z.infer<typeof releaseExpiredClaimsSchema>) => {
      const released = await escalationService.releaseExpiredClaims();
      return {
        content: [{ type: 'text' as const, text: JSON.stringify({ released }) }],
      };
    },
  );

  // mirrors POST /api/escalations/bulk-triage
  (server as any).registerTool(
    'bulk_triage',
    {
      title: 'Bulk Triage',
      description:
        'Resolve escalations for triage and start mcpTriage workflows. ' +
        'Each escalation is marked resolved with needsTriage=true, then ' +
        'a triage workflow is started to remediate the issue.',
      inputSchema: bulkTriageSchema,
    },
    async (args: z.infer<typeof bulkTriageSchema>, extra?: ToolCallExtra) => {
      const caller = externalCaller(extra);
      if (caller) {
        const perm = await checkBulkPermission(caller.userId, args.ids);
        if (!perm.allowed) {
          return { content: [{ type: 'text' as const, text: JSON.stringify({ error: perm.error }) }], isError: true };
        }
      }
      const resolved = await escalationService.bulkResolveForTriage(args.ids, args.hint);
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            triaged: resolved.length,
            escalation_ids: resolved.map((e) => e.id),
          }),
        }],
      };
    },
  );

  // mirrors POST /api/escalations/claim-by-metadata
  (server as any).registerTool(
    'claim_by_metadata',
    {
      title: 'Claim by Metadata',
      description:
        'Find and claim an escalation by metadata key-value pair.',
      inputSchema: claimByMetadataSchema,
    },
    async (args: z.infer<typeof claimByMetadataSchema>, extra?: ToolCallExtra) => {
      const result = await escalationMetaApi.claimByMetadata(args, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/resolve-by-metadata
  (server as any).registerTool(
    'resolve_by_metadata',
    {
      title: 'Resolve by Metadata',
      description:
        'Find and resolve an escalation by metadata key-value pair.',
      inputSchema: resolveByMetadataSchema,
    },
    async (args: z.infer<typeof resolveByMetadataSchema>, extra?: ToolCallExtra) => {
      const result = await escalationMetaApi.resolveByMetadata(args, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // ── Bulk operations ─────────────────────────────────────────────────────────

  // mirrors POST /api/escalations/bulk-claim
  (server as any).registerTool(
    'bulk_claim',
    {
      title: 'Bulk Claim',
      description: 'Claim multiple escalations in a single operation.',
      inputSchema: bulkClaimSchema,
    },
    async (args: z.infer<typeof bulkClaimSchema>, extra?: ToolCallExtra) => {
      const result = await escalationBulkApi.bulkClaim(args, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/bulk-assign
  (server as any).registerTool(
    'bulk_assign',
    {
      title: 'Bulk Assign',
      description: 'Assign multiple escalations to a specific user. Rows under a live claim are skipped unless reassign=true (the admin takeover).',
      inputSchema: bulkAssignSchema,
    },
    async (args: z.infer<typeof bulkAssignSchema>, extra?: ToolCallExtra) => {
      const result = await escalationBulkApi.bulkAssign(args, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/bulk-unassign
  (server as any).registerTool(
    'bulk_unassign',
    {
      title: 'Bulk Unassign',
      description: 'Return claimed escalations to the available pool — the admin override of a live claim. Unclaimed and terminal rows are skipped.',
      inputSchema: bulkUnassignSchema,
    },
    async (args: z.infer<typeof bulkUnassignSchema>, extra?: ToolCallExtra) => {
      const result = await escalationBulkApi.bulkUnassign(args, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors PATCH /api/escalations/bulk-escalate
  (server as any).registerTool(
    'bulk_escalate',
    {
      title: 'Bulk Escalate',
      description: 'Escalate multiple escalations to a different role.',
      inputSchema: bulkEscalateSchema,
    },
    async (args: z.infer<typeof bulkEscalateSchema>, extra?: ToolCallExtra) => {
      const result = await escalationBulkApi.bulkEscalate(args, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors POST /api/escalations/bulk-cancel
  (server as any).registerTool(
    'bulk_cancel',
    {
      title: 'Bulk Cancel',
      description: 'Cancel multiple pending escalations in a single operation.',
      inputSchema: bulkCancelSchema,
    },
    async (args: z.infer<typeof bulkCancelSchema>, extra?: ToolCallExtra) => {
      const result = await escalationApi.bulkCancel(args, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );

  // mirrors PATCH /api/escalations/priority
  (server as any).registerTool(
    'update_priority',
    {
      title: 'Update Priority',
      description: 'Update the priority of multiple escalations.',
      inputSchema: updatePrioritySchema,
    },
    async (args: z.infer<typeof updatePrioritySchema>, extra?: ToolCallExtra) => {
      const result = await escalationBulkApi.updatePriority(args, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
    },
  );
}
