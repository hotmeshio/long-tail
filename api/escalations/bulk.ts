import * as escalationService from '../../services/escalation';
import * as userService from '../../services/user';
import * as roleService from '../../services/role';
import * as taskService from '../../services/task';
import { createClient } from '../../workers';
import { JOB_EXPIRE_SECS } from '../../modules/defaults';
import { validateIds, checkBulkPermission, publishBulkClaimEvents, publishBulkReassignEvents, publishBulkReleaseEvents, hasGlobalEscalationAccess } from './helpers';
import type { LTApiResult, LTApiAuth } from '../../types/sdk';

// ── Bulk routes ────────────────────────────────────────────────────────────

/**
 * Release all escalation claims past their `assigned_until` deadline.
 *
 * Typically called on a maintenance schedule. Returns the count of
 * released claims.
 *
 * @returns `{ status: 200, data: { released: number } }`
 */
export async function releaseExpiredClaims(): Promise<LTApiResult> {
  try {
    const released = await escalationService.releaseExpiredClaims();
    return { status: 200, data: { released } };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/**
 * Update priority for one or more escalations.
 *
 * @param input.ids — array of escalation UUIDs
 * @param input.priority — new priority (1=critical, 2=high, 3=medium, 4=low)
 * @param auth — authenticated user context (admin or role-holder required)
 * @returns `{ status: 200, data: { updated: number } }`
 */
export async function updatePriority(
  input: { ids: string[]; priority: number },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    const { ids, priority } = input;
    if (!validateIds(ids)) {
      return { status: 400, error: 'ids must be a non-empty array' };
    }
    if (![1, 2, 3, 4].includes(priority)) {
      return { status: 400, error: 'priority must be 1, 2, 3, or 4' };
    }

    const perm = await checkBulkPermission(auth.userId, ids);
    if (!perm.allowed) return perm;

    const updated = await escalationService.updateEscalationsPriority(ids, priority as any);
    return { status: 200, data: { updated } };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/**
 * Claim multiple escalations at once for the authenticated user.
 *
 * @param input.ids — array of escalation UUIDs
 * @param input.durationMinutes — claim duration (default: 30)
 * @param auth — authenticated user context
 * @returns `{ status: 200, data: { claimed, skipped } }`
 */
export async function bulkClaim(
  input: { ids: string[]; durationMinutes?: number },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    const { ids, durationMinutes } = input;
    if (!validateIds(ids)) {
      return { status: 400, error: 'ids must be a non-empty array' };
    }

    const perm = await checkBulkPermission(auth.userId, ids);
    if (!perm.allowed) return perm;

    const result = await escalationService.bulkClaimEscalations(
      ids,
      auth.userId,
      durationMinutes ?? 30,
    );

    if (result.claimed > 0) publishBulkClaimEvents(ids, auth.userId);

    return { status: 200, data: result };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/**
 * Assign multiple escalations to a specific user — by id-set OR by query
 * (exactly one).
 *
 * The query form (`{ role, facets? }`) is one atomic statement: selection and
 * claim happen in the same UPDATE, so a row that re-parks between a search and
 * an ids-assign is still captured. Use it whenever the population is
 * describable by filter (e.g. a walk's plates by `walkId` facet).
 *
 * Non-superadmin callers must verify the target user holds each
 * escalation's role (the query form requires exactly the declared role).
 * The query form also requires the caller to manage that role's queue
 * (write_scope all); read-only and self-scope members may not assign.
 * Publishes claim events for assigned items.
 *
 * @param input.ids — array of escalation UUIDs (ids form)
 * @param input.query — `{ role, facets? }` selector (query form)
 * @param input.targetUserId — user to assign to
 * @param input.durationMinutes — assignment duration (default: 30)
 * @param input.reassign — also take over rows under a LIVE claim (ids form
 *   only; requires admin/superadmin). Default false: live claims are skipped
 *   and counted in `skipped`.
 * @param auth — authenticated user context
 * @returns `{ status: 200, data: { assigned, skipped } }`
 */
export async function bulkAssign(
  input: {
    ids?: string[];
    query?: { role: string; facets?: Record<string, unknown> };
    targetUserId: string;
    durationMinutes?: number;
    reassign?: boolean;
  },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    const { ids, query, targetUserId, durationMinutes, reassign } = input;
    if (!targetUserId || typeof targetUserId !== 'string') {
      return { status: 400, error: 'targetUserId is required' };
    }
    const hasIds = Array.isArray(ids) && ids.length > 0;
    const hasQuery = !!query && typeof query === 'object';
    if (hasIds === hasQuery) {
      return { status: 400, error: 'provide exactly one of ids or query' };
    }
    if (reassign === true && hasQuery) {
      return { status: 400, error: 'reassign requires the ids form' };
    }
    // Taking over a LIVE claim is a management override — stricter than
    // pre-assigning pool rows, which role-scoped admins may do.
    if (reassign === true && !(await hasGlobalEscalationAccess(auth.userId))) {
      return { status: 403, error: 'Forbidden: reassign requires admin access' };
    }

    if (hasQuery) {
      if (!query!.role || typeof query!.role !== 'string') {
        return { status: 400, error: 'query.role is required' };
      }
      // RBAC, query form: the caller must manage the queried role's queue
      // (write_scope all, or global), and the target user must hold the role.
      const hasGlobal = await hasGlobalEscalationAccess(auth.userId);
      if (!hasGlobal) {
        const callerScope = await userService.getRoleScope(auth.userId, query!.role);
        if (!callerScope) {
          return { status: 404, error: 'One or more escalations not found' };
        }
        if (callerScope.write !== 'all') {
          return { status: 403, error: `You do not have permission to manage the "${query!.role}" queue` };
        }
        const targetHasRole = await userService.hasRole(targetUserId, query!.role);
        if (!targetHasRole) {
          return { status: 400, error: `Target user does not hold the "${query!.role}" role` };
        }
      }

      const result = await escalationService.bulkAssignEscalationsByQuery(
        { role: query!.role, facets: query!.facets },
        targetUserId,
        durationMinutes ?? 30,
      );
      if (result.assigned > 0) publishBulkClaimEvents(result.ids, targetUserId, query!.role);
      return { status: 200, data: { assigned: result.assigned, skipped: 0 } };
    }

    if (!validateIds(ids!)) {
      return { status: 400, error: 'ids must be a non-empty array' };
    }

    const perm = await checkBulkPermission(auth.userId, ids!);
    if (!perm.allowed) return perm;

    // Non-superadmin: target user must hold each escalation's role
    const hasGlobal = await hasGlobalEscalationAccess(auth.userId);
    if (!hasGlobal) {
      const roles = await escalationService.getEscalationRoles(ids!);
      for (const role of roles) {
        const targetHasRole = await userService.hasRole(targetUserId, role);
        if (!targetHasRole) {
          return { status: 400, error: `Target user does not hold the "${role}" role` };
        }
      }
    }

    if (reassign === true) {
      const result = await escalationService.bulkReassignEscalations(
        ids!,
        targetUserId,
        durationMinutes ?? 30,
      );
      if (result.assigned > 0) {
        const priorById = new Map(result.changes.map((c) => [c.id, c.prior_assignee]));
        publishBulkClaimEvents(result.changes.map((c) => c.id), targetUserId, undefined, priorById);
      }
      return { status: 200, data: { assigned: result.assigned, skipped: result.skipped } };
    }

    const result = await escalationService.bulkAssignEscalations(
      ids!,
      targetUserId,
      durationMinutes ?? 30,
    );

    if (result.assigned > 0) publishBulkClaimEvents(ids!, targetUserId);

    return { status: 200, data: result };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/**
 * Return claimed escalations to the available pool — the admin override of
 * someone else's live claim (self-return stays the release verb). One
 * guarded statement; unclaimed and terminal rows are skipped. Publishes a
 * `released` event per returned row with the acting admin in the delta.
 *
 * RBAC: admin/superadmin (global escalation access) only.
 *
 * @param input.ids — array of escalation UUIDs
 * @returns `{ status: 200, data: { unassigned, skipped } }`
 */
export async function bulkUnassign(
  input: { ids?: string[] },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    if (!validateIds(input.ids ?? [])) {
      return { status: 400, error: 'ids must be a non-empty array' };
    }
    if (!(await hasGlobalEscalationAccess(auth.userId))) {
      return { status: 403, error: 'Forbidden: unassign requires admin access' };
    }

    const result = await escalationService.bulkUnassignEscalations(input.ids!);
    if (result.unassigned > 0) publishBulkReleaseEvents(result.changes, auth.userId);
    return { status: 200, data: { unassigned: result.unassigned, skipped: result.skipped } };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/**
 * Route multiple escalations to a different role. The caller must manage
 * every departing role and be authorized to escalate from each to the target,
 * the same check the single escalate path applies.
 *
 * @param input.ids — array of escalation UUIDs
 * @param input.targetRole — destination role
 * @param auth — authenticated user context
 * @returns `{ status: 200, data: { updated: number } }` or 403
 */
export async function bulkEscalate(
  input: { ids: string[]; targetRole: string },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    const { ids, targetRole } = input;
    if (!validateIds(ids)) {
      return { status: 400, error: 'ids must be a non-empty array' };
    }
    if (!targetRole || typeof targetRole !== 'string') {
      return { status: 400, error: 'targetRole is required' };
    }

    const perm = await checkBulkPermission(auth.userId, ids);
    if (!perm.allowed) return perm;

    // Departing roles are read before the move so each reassignment can
    // publish under BOTH queues — the one the row leaves and the one it
    // joins (same contract as the single escalate path).
    const beforeRows = await escalationService.getEscalationScopeRows(ids);
    const denied = await refuseEscalationTarget(auth.userId, beforeRows, targetRole);
    if (denied) return denied;
    const updated = await escalationService.bulkEscalateToRole(ids, targetRole);
    if (updated > 0) publishBulkReassignEvents(beforeRows, targetRole);
    return { status: 200, data: { updated } };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/** The single escalate path's target check, applied once per departing role. */
async function refuseEscalationTarget(
  userId: string,
  rows: { role: string }[],
  targetRole: string,
): Promise<LTApiResult | null> {
  const departingRoles = [...new Set(rows.map((row) => row.role))];
  for (const role of departingRoles) {
    if (!(await roleService.canEscalateTo(userId, role, targetRole))) {
      return { status: 403, error: 'Not authorized to escalate to this role' };
    }
  }
  return null;
}

/**
 * Trigger AI triage for multiple escalations.
 *
 * Resolves each escalation and starts a triage workflow that uses MCP
 * tools to analyze and potentially auto-resolve the issue.
 *
 * @param input.ids — array of escalation UUIDs
 * @param input.hint — optional natural-language guidance for the triage AI
 * @param auth — authenticated user context
 * @returns `{ status: 200, data: { triaged, workflows } }`
 */
export async function bulkTriage(
  input: { ids: string[]; hint?: string },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    const { ids, hint } = input;
    if (!validateIds(ids)) {
      return { status: 400, error: 'ids must be a non-empty array' };
    }

    const perm = await checkBulkPermission(auth.userId, ids);
    if (!perm.allowed) return perm;

    const resolved = await escalationService.bulkResolveForTriage(ids, hint);
    const client = createClient();
    const workflowIds: string[] = [];

    for (const escalation of resolved) {
      const triageWorkflowId = await startTriageWorkflow(
        escalation,
        hint,
        auth.userId,
        client,
      );
      workflowIds.push(triageWorkflowId);
    }

    return { status: 200, data: { triaged: resolved.length, workflows: workflowIds } };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

// ── Triage workflow launcher (shared by bulkTriage) ────────────────────────

async function startTriageWorkflow(
  escalation: any,
  hint: string | undefined,
  userId: string | undefined,
  client: ReturnType<typeof createClient>,
): Promise<string> {
  let escalationPayload: Record<string, any> = {};
  if (escalation.escalation_payload) {
    try {
      escalationPayload = JSON.parse(escalation.escalation_payload as string);
    } catch {}
  }

  let envelope: Record<string, any> = {};
  if (escalation.envelope) {
    try {
      envelope = JSON.parse(escalation.envelope as string);
    } catch {}
  }

  // Deterministic id: an escalation is terminal-once, so `triage-<id>` is unique for
  // its lifetime. A retry re-targets the same triage job (HotMesh upserts jobs by
  // (workflowId, app_id)) instead of spawning a duplicate. NOTE: the bulk flow
  // resolves the set FIRST (bulkResolveForTriage) then starts triage per row, so a
  // crash between the set-resolve and a given start leaves that escalation
  // resolved-but-not-triaged — a retry's resolveMany returns only freshly-resolved
  // rows and will not re-drive it. Closing that gap needs a durable orchestrator
  // (resolve+triage in one workflow); tracked as a follow-up, not fixed here.
  const triageWorkflowId = `triage-${escalation.id}`;

  const triageEnvelope = {
    data: {
      escalationId: escalation.id,
      originId: escalation.origin_id ?? undefined,
      originalWorkflowType: escalation.workflow_type,
      originalTaskQueue: escalation.task_queue,
      originalTaskId: escalation.task_id,
      escalationPayload,
      resolverPayload: {
        _lt: { needsTriage: true, ...(hint ? { hint } : {}) },
      },
    },
    metadata: envelope.metadata || {},
    lt: { ...(envelope.lt || {}), userId },
  };

  const routing = escalation.task_id
    ? ((await taskService.getTask(escalation.task_id))?.metadata as Record<string, any> | null)
    : null;

  await taskService.createTask({
    workflow_id: triageWorkflowId,
    workflow_type: 'mcpTriage',
    lt_type: 'mcpTriage',
    task_queue: 'long-tail-system',
    signal_id: `lt-triage-${triageWorkflowId}`,
    parent_workflow_id: routing?.parentWorkflowId || triageWorkflowId,
    origin_id: escalation.origin_id || triageWorkflowId,
    parent_id: escalation.parent_id ?? undefined,
    envelope: JSON.stringify(triageEnvelope),
    metadata: routing || undefined,
  });

  await client.workflow.start({
    workflowName: 'mcpTriage',
    args: [triageEnvelope],
    taskQueue: 'long-tail-system',
    workflowId: triageWorkflowId,
    expire: JOB_EXPIRE_SECS,
    entity: 'mcpTriage',
  } as any);

  return triageWorkflowId;
}
