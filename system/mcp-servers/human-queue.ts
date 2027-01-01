import * as crypto from 'crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { loggerRegistry } from '../../lib/logger';
import { callerAuth, type ToolCallExtra } from './caller-auth';
import { registeredToolCount, removeTools } from '../../services/mcp/registered-tools';
import { durableProviderRegistry } from '../../services/durable-provider';
import { registerEscalationLookupsTool } from './human-queue-lookups';
import { registerEscalationFilesTool, registerReadEscalationFileTool } from './human-queue-files';
import * as escalationService from '../../services/escalation';
import { assessResolverPayload, toValidationErrorBody } from '../../services/escalation/resolver-validation';
import type { ReviewFacets } from '../../shared/form-validation';
import { getEnforcingRoles } from '../../services/role/enforcement-cache';
import { ESCALATION_METADATA_KEYS } from '../../types/escalation';
import { embeddedFormSchema } from '../../shared/form-validation/embedded-form';

/** The form an agent should fill: a form embedded in the envelope, else the role's. Rows embedding in metadata keep the role's form here. */
function formForAgent(
  row: { metadata?: unknown; envelope?: unknown },
  roleForm: Record<string, any> | null,
): Record<string, any> | null {
  const md = row.metadata as Record<string, unknown> | null | undefined;
  if (md?.[ESCALATION_METADATA_KEYS.FORM_SCHEMA]) return roleForm;
  return embeddedFormSchema({ envelope: row.envelope }) ?? roleForm;
}
import {
  escalateSchema,
  checkResolutionSchema,
  getAvailableWorkSchema,
  claimAndResolveSchema,
  resolveEscalationSchema,
  resolveBatchItemSchema,
  escalateAndWaitSchema,
  accumulateItemSchema,
  removeItemSchema,
} from './human-queue-schemas';

let server: McpServer | null = null;

type ToolRejection = { content: Array<{ type: 'text'; text: string }>; isError: true };

/**
 * Schema enforcement for the MCP resolve tools — the same gate the HTTP
 * surfaces run (agents and the sim workforce submit through these tools, so
 * they get the same contract and the same canonical violation body). Costs
 * zero reads when no role enforces (cached set); otherwise one row read.
 * Returns the MCP error content when the payload is rejected, and the review
 * facets a passing single-row resolve stamps onto the row.
 */
async function assessResolveToolPayload(
  escalationId: string,
  payload: Record<string, any>,
): Promise<{ rejected: ToolRejection | null; facets: ReviewFacets | null }> {
  const enforcing = await getEnforcingRoles();
  if (enforcing.size === 0) return { rejected: null, facets: null };
  const escalation = await escalationService.getEscalation(escalationId);
  if (!escalation || !enforcing.has(escalation.role)) return { rejected: null, facets: null };
  const { violation, facets } = await assessResolverPayload(escalation, payload);
  if (!violation) return { rejected: null, facets };
  return {
    rejected: {
      content: [{ type: 'text' as const, text: JSON.stringify(toValidationErrorBody(violation)) }],
      isError: true,
    },
    facets: null,
  };
}

async function checkResolveToolPayload(
  escalationId: string,
  payload: Record<string, any>,
): Promise<ToolRejection | null> {
  return (await assessResolveToolPayload(escalationId, payload)).rejected;
}

/**
 * Create the Long Tail Human Queue MCP server.
 *
 * Registers the tools that expose the escalation API:
 * - escalate_to_human — create a new escalation (fire-and-forget)
 * - check_resolution — check escalation status
 * - get_escalation_lookups — read the knowledge editions pinned on an escalation the caller may read
 * - get_escalation_files: sign the stored files an escalation the caller may read names
 * - read_escalation_file: one named file's bytes, when the deployment turns it on
 * - get_available_work — list available escalations by role
 * - claim_and_resolve — claim + resolve in one step
 * - resolve_escalation — resolve an already-claimed escalation
 * - resolve_batch_item — submit one declared item of a batch escalation
 * - accumulate_item — add one item to an open accumulator escalation
 * - remove_item — remove one held item from an open accumulator escalation
 * - escalate_and_wait — create escalation and return signal for durable wait
 *
 * The server is created with tools registered but no transport
 * auto-connected. Callers connect a transport programmatically
 * or via the Streamable HTTP endpoint.
 */
export async function createHumanQueueServer(options?: {
  name?: string;
}): Promise<McpServer> {
  if (server) return server;

  const name = options?.name || 'long-tail-human-queue';
  server = new McpServer({ name, version: '1.0.0' });

  // ── escalate_to_human ───────────────────────────────────────────────
  (server as any).registerTool(
    'escalate_to_human',
    {
      title: 'Escalate to Human',
      description: 'Create a new escalation for human review. Returns the escalation ID.',
      inputSchema: escalateSchema,
    },
    async (args: z.infer<typeof escalateSchema>) => {
      const metadata: Record<string, any> = { source: 'mcp_server' };
      if (args.schema_version != null) {
        metadata[ESCALATION_METADATA_KEYS.SCHEMA_VERSION] = args.schema_version;
      }
      const escalation = await escalationService.createEscalation({
        type: args.type || 'mcp',
        subtype: args.subtype || 'tool_call',
        description: args.message,
        priority: args.priority,
        role: args.role,
        envelope: JSON.stringify(args.data || {}),
        metadata,
      });
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            escalation_id: escalation.id,
            status: escalation.status,
            role: escalation.role,
            created_at: escalation.created_at,
          }),
        }],
      };
    },
  );

  // ── check_resolution ────────────────────────────────────────────────
  (server as any).registerTool(
    'check_resolution',
    {
      title: 'Check Escalation Resolution',
      description: 'Check an escalation. When resolved, returns the resolver payload. When pending, returns the role\'s form_schema — the fields (and their x-lt-bind payload paths) to submit when resolving.',
      inputSchema: checkResolutionSchema,
    },
    async (args: z.infer<typeof checkResolutionSchema>) => {
      // Single query: the escalation plus its role's form, resolved to the pinned
      // version (or latest) — the same JOIN the HTTP GET uses, so an agent sees
      // the same form the dashboard renders.
      const detail = await escalationService.getEscalationWithFormSchema(args.escalation_id);
      if (!detail) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ error: 'Escalation not found' }),
          }],
          isError: true,
        };
      }
      const escalation = detail.escalation;
      const result: Record<string, any> = {
        escalation_id: escalation.id,
        status: escalation.status,
      };
      if (escalation.status === 'resolved' && escalation.resolver_payload) {
        try {
          result.resolver_payload = JSON.parse(escalation.resolver_payload);
        } catch {
          result.resolver_payload = escalation.resolver_payload;
        }
        result.resolved_at = escalation.resolved_at;
      } else if (escalation.status === 'pending' && formForAgent(escalation, detail.form_schema)) {
        // The shape the resolver payload should take (fields + x-lt-bind paths).
        result.form_schema = formForAgent(escalation, detail.form_schema);
        // Tell the agent when this role ENFORCES the form: an incomplete or
        // mis-typed payload will be rejected with a schema_validation error.
        if ((await getEnforcingRoles()).has(escalation.role)) {
          result.schema_enforced = true;
        }
      }
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result) }],
      };
    },
  );

  registerEscalationLookupsTool(server);
  registerEscalationFilesTool(server);
  registerReadEscalationFileTool(server);

  // ── get_available_work ──────────────────────────────────────────────
  (server as any).registerTool(
    'get_available_work',
    {
      title: 'Get Available Work',
      description: 'List available escalations for a role. Returns pending, unassigned escalations.',
      inputSchema: getAvailableWorkSchema,
    },
    async (args: z.infer<typeof getAvailableWorkSchema>) => {
      const { escalations } = await escalationService.listAvailableEscalations({
        role: args.role,
        limit: args.limit,
      });
      const items = escalations.map((e) => ({
        escalation_id: e.id,
        type: e.type,
        subtype: e.subtype,
        description: e.description,
        priority: e.priority,
        role: e.role,
        created_at: e.created_at,
      }));
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({ count: items.length, escalations: items }),
        }],
      };
    },
  );

  // ── claim_and_resolve ───────────────────────────────────────────────
  (server as any).registerTool(
    'claim_and_resolve',
    {
      title: 'Claim and Resolve',
      description: 'Claim an escalation and immediately resolve it with a payload. Atomic operation. Roles with enforce_schema validate the payload against the form_schema (see check_resolution) and reject violations with a schema_validation error listing each field.',
      inputSchema: claimAndResolveSchema,
    },
    async (args: z.infer<typeof claimAndResolveSchema>) => {
      // Validate BEFORE claiming — a rejected payload must never strand a claim.
      const { rejected, facets } = await assessResolveToolPayload(args.escalation_id, args.payload);
      if (rejected) return rejected;

      const claimed = await escalationService.claimEscalation(
        args.escalation_id,
        args.resolver_id,
        5, // 5 minute claim for immediate resolution
      );
      if (!claimed) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ error: 'Escalation not available for claim' }),
          }],
          isError: true,
        };
      }
      const resolved = await escalationService.resolveEscalation(
        args.escalation_id,
        args.payload,
        facets ?? undefined,
      );
      if (!resolved) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ error: 'Failed to resolve escalation' }),
          }],
          isError: true,
        };
      }
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            escalation_id: resolved.id,
            status: resolved.status,
            resolved_at: resolved.resolved_at,
          }),
        }],
      };
    },
  );

  // ── resolve_escalation ──────────────────────────────────────────────
  (server as any).registerTool(
    'resolve_escalation',
    {
      title: 'Resolve Escalation',
      description: 'Resolve an already-claimed escalation with a payload. Use when the claim happened externally (e.g. via API). Roles with enforce_schema validate the payload against the form_schema (see check_resolution) and reject violations with a schema_validation error listing each field.',
      inputSchema: resolveEscalationSchema,
    },
    async (args: z.infer<typeof resolveEscalationSchema>) => {
      const { rejected, facets } = await assessResolveToolPayload(args.escalation_id, args.payload);
      if (rejected) return rejected;

      const resolved = await escalationService.resolveEscalation(
        args.escalation_id,
        args.payload,
        facets ?? undefined,
      );
      if (!resolved) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ error: 'Failed to resolve escalation' }),
          }],
          isError: true,
        };
      }
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            escalation_id: resolved.id,
            status: resolved.status,
            resolved_at: resolved.resolved_at,
          }),
        }],
      };
    },
  );

  // ── resolve_batch_item ─────────────────────────────────────────────
  (server as any).registerTool(
    'resolve_batch_item',
    {
      title: 'Resolve Batch Item',
      description: 'Submit ONE declared item of a batch escalation (a wait created with batch item keys). '
        + 'Interim items return outcome "accepted" with the count remaining; the LAST item completes the '
        + 'escalation and wakes the waiting workflow with the full item collection. Duplicate or undeclared '
        + 'item keys are rejected. The payload validates against the same form_schema a single-item resolve uses.',
      inputSchema: resolveBatchItemSchema,
    },
    async (args: z.infer<typeof resolveBatchItemSchema>, extra?: ToolCallExtra) => {
      const rejected = await checkResolveToolPayload(args.escalation_id, args.payload);
      if (rejected) return rejected;

      // The fill's actor is the caller: the person at /mcp, else lt-system.
      const actor = (await callerAuth(extra)).userId;
      const result = await escalationService.resolveBatchItem(
        args.escalation_id,
        args.item_key,
        args.payload,
        { source: 'mcp_server' },
        undefined,
        undefined,
        actor,
      );
      if (result.outcome !== 'accepted' && result.outcome !== 'completed') {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ error: `Batch item not accepted: ${result.outcome}`, outcome: result.outcome }),
          }],
          isError: true,
        };
      }
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            escalation_id: args.escalation_id,
            outcome: result.outcome,
            remaining: result.remaining,
            status: result.escalation?.status,
          }),
        }],
      };
    },
  );

  // ── accumulate_item ────────────────────────────────────────────────
  (server as any).registerTool(
    'accumulate_item',
    {
      title: 'Accumulate Item',
      description: 'Add ONE item to an open accumulator escalation (a wait declared with accumulate). '
        + 'Interim adds return outcome "accepted" with the count held and the remaining slots; the add that '
        + 'reaches max completes the escalation and wakes the waiting workflow with the ordered collection. '
        + 'A key already held is rejected. Name a reciprocal to write a second accumulator row (for example '
        + 'the item\'s own escalation) in the same statement, both or neither.',
      inputSchema: accumulateItemSchema,
    },
    async (args: z.infer<typeof accumulateItemSchema>) => {
      if (args.payload) {
        const rejected = await checkResolveToolPayload(args.escalation_id, args.payload);
        if (rejected) return rejected;
      }
      const result = await escalationService.accumulateItem(args.escalation_id, {
        itemKey: args.item_key,
        payload: args.payload,
        metadata: { source: 'mcp_server' },
        actor: 'mcp_server',
        reciprocal: args.reciprocal,
      });
      if (result.outcome !== 'accepted' && result.outcome !== 'completed') {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ error: `Item not accepted: ${result.outcome}`, outcome: result.outcome }),
          }],
          isError: true,
        };
      }
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            escalation_id: args.escalation_id,
            outcome: result.outcome,
            count: result.count,
            remaining: result.remaining,
            status: result.escalation?.status,
            ...(result.reciprocal
              ? { reciprocal: { escalation_id: result.reciprocal.escalation.id, outcome: result.reciprocal.outcome, count: result.reciprocal.count } }
              : {}),
          }),
        }],
      };
    },
  );

  // ── remove_item ────────────────────────────────────────────────────
  (server as any).registerTool(
    'remove_item',
    {
      title: 'Remove Item',
      description: 'Remove ONE held item from a pending open accumulator escalation. The row stays pending and the '
        + 'waiting workflow is never woken. Name a reciprocal to remove the container from that row in the same statement.',
      inputSchema: removeItemSchema,
    },
    async (args: z.infer<typeof removeItemSchema>) => {
      const result = await escalationService.removeAccumulatedItem(args.escalation_id, {
        itemKey: args.item_key,
        actor: 'mcp_server',
        reciprocal: args.reciprocal,
      });
      if (result.outcome !== 'removed') {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ error: `Item not removed: ${result.outcome}`, outcome: result.outcome }),
          }],
          isError: true,
        };
      }
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({ escalation_id: args.escalation_id, outcome: 'removed', count: result.count }),
        }],
      };
    },
  );

  // ── escalate_and_wait ──────────────────────────────────────────────
  (server as any).registerTool(
    'escalate_and_wait',
    {
      title: 'Escalate and Wait',
      description:
        'Create an escalation and pause the workflow until a human responds. ' +
        'Returns a signal ID that the workflow uses to wait. ' +
        'Preferred over escalate_to_human + check_resolution polling.',
      inputSchema: escalateAndWaitSchema,
    },
    async (args: z.infer<typeof escalateAndWaitSchema> & { _yaml_signal_routing?: Record<string, any> }) => {
      const signalId = `wait-for-human-${crypto.randomUUID()}`;

      // YAML workflows inject _yaml_signal_routing to override Durable's signalId-based routing
      const yamlRouting = args._yaml_signal_routing;
      const signalRouting = yamlRouting
        ? { ...yamlRouting, signalId }
        : { signalId };

      const metadata: Record<string, any> = {
        source: 'mcp_server',
        signal_routing: signalRouting,
      };
      if (args.form_schema) {
        metadata[ESCALATION_METADATA_KEYS.FORM_SCHEMA] = args.form_schema;
      }
      if (args.schema_version != null) {
        metadata[ESCALATION_METADATA_KEYS.SCHEMA_VERSION] = args.schema_version;
      }

      const escalation = await escalationService.createEscalation({
        type: args.type || 'mcp',
        subtype: args.subtype || 'wait_for_human',
        description: args.message,
        priority: args.priority,
        role: args.role,
        envelope: JSON.stringify(args.data || {}),
        metadata,
        // YAML routing provides workflow context for dashboard visibility
        workflow_type: yamlRouting?.workflowType,
        workflow_id: yamlRouting?.workflowId,
        task_queue: yamlRouting?.taskQueue,
      });

      if (args.assigned_to) {
        await escalationService.claimEscalation(escalation.id, args.assigned_to, 240);
      }

      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            type: 'waitFor',
            signalId,
            escalationId: escalation.id,
          }),
        }],
      };
    },
  );

  // escalate_and_wait hands back a HotMesh signal id; other engines wait through conditional().
  if (!durableProviderRegistry.isNative) removeTools(server, ['escalate_and_wait']);
  loggerRegistry.info(`[lt-mcp:server] ${name} ready (${registeredToolCount(server)} tools registered)`);
  return server;
}

/** Get the current MCP server instance. */
export function getServer(): McpServer | null {
  return server;
}

/** Stop the MCP server and release resources. */
export async function stopServer(): Promise<void> {
  if (server) {
    await server.close();
    server = null;
    loggerRegistry.info('[lt-mcp:server] stopped');
  }
}
