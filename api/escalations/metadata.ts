import * as escalationService from '../../services/escalation';
import {
  getEscalationReadScope,
  getEscalationWriteScope,
  resolveAssignee,
  type ProvisionIfAbsent,
} from './helpers';
import { assessResolverPayload } from '../../services/escalation/resolver-validation';
import { getEnforcingRoles } from '../../services/role/enforcement-cache';
import { validationFailure } from './resolve';
import { refuseSignalTarget } from './stored-invocation';
import { refuseLockedFacets, refuseLockedFacetsOnSelection } from './locked-facets';
import type { LTApiAuth, LTApiResult } from '../../types/sdk';
import type { ScanAvailability } from '../../types';
import { isUuid } from '../../lib/uuid';
import { hasFacetValue } from '../../lib/facet-value';
import type { FacetValue } from '../../types/facets';
import { stampResolution } from './provenance';

/**
 * Intersect the caller's scope roles with an optional caller-supplied
 * restriction (e.g. a scan step's expected queues). Global scope with no
 * restriction stays unfiltered (null); a restriction always applies. An
 * empty intersection returns [] — which matches nothing in the SQL filter,
 * the correct fail-closed outcome.
 */
export function restrictScopeRoles(
  scopeRoles: string[],
  global: boolean,
  restrictRoles?: string[],
): string[] | null {
  if (!restrictRoles || restrictRoles.length === 0) return global ? null : scopeRoles;
  if (global) return restrictRoles;
  return scopeRoles.filter((r) => restrictRoles.includes(r));
}

/**
 * Find escalations by a metadata key-value pair.
 *
 * Single query with window function for count. Results are
 * RBAC-scoped to the caller's visible roles.
 */
export async function findByMetadata(
  input: { key: string; value: string; status?: string; limit?: number; offset?: number },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    if (!input.key || !hasFacetValue(input.value)) {
      return { status: 400, error: 'key and value are required' };
    }
    // RBAC scoped IN SQL: the caller's read scope (read_all roles see every match;
    // read_self roles see only matches assigned to them) reaches the scoped query's
    // WHERE and COUNT. Global access → no filter. Never filter a fetched page
    // controller-side — that shrinks the page and reports a wrong total.
    const scope = await getEscalationReadScope(auth.userId);
    if (!scope.global && scope.allRoles.length === 0 && scope.selfRoles.length === 0) {
      return { status: 200, data: { escalations: [], total: 0 } };
    }
    const result = await escalationService.findByMetadata(
      input.key, input.value, input.status, input.limit, input.offset,
      scope.global
        ? undefined
        : { allRoles: scope.allRoles, selfRoles: scope.selfRoles, meUserId: auth.userId },
    );
    return { status: 200, data: result };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/**
 * Claim an escalation by metadata key-value pair.
 *
 * Single atomic query. RBAC is enforced in the SQL WHERE clause —
 * if the caller doesn't have an allowed role, zero rows match and
 * the claim never happens. No pre-flight find, no TOCTOU.
 */
export async function claimByMetadata(
  input: {
    key: string; value: FacetValue; durationMinutes?: number; assignee?: string; metadata?: Record<string, any>;
    provisionIfAbsent?: ProvisionIfAbsent; restrictRoles?: string[];
    /** Claims only this row, when it still matches every other condition. */
    assertId?: string;
  },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    if (!input.key || !hasFacetValue(input.value)) {
      return { status: 400, error: 'key and value are required' };
    }
    if (input.assertId !== undefined && !isUuid(input.assertId)) {
      return { status: 404, error: 'No pending escalation found for this metadata' };
    }
    const signalTarget = refuseSignalTarget(input.metadata);
    if (signalTarget) return signalTarget;

    const resolved = await resolveAssignee(input.assignee, auth, input.provisionIfAbsent);
    if ('error' in resolved) return resolved.error;
    const claimUserId = resolved.userId;

    // Write-scope: global → no filter; otherwise restrict to write_all roles. The
    // SDK claim-by-metadata uses a flat role filter and cannot enforce write_self
    // ownership, so self-scope members are excluded from this path (their items
    // are pre-claimed and acted on by id). An optional caller restriction
    // (expected queues) intersects with the scope inside the same SQL filter.
    const writeScope = await getEscalationWriteScope(auth.userId);
    const allowedRoles = restrictScopeRoles(
      writeScope.allRoles, writeScope.global, input.restrictRoles,
    );
    const locked = await refuseLockedFacetsOnSelection(input.metadata, { [input.key]: input.value }, allowedRoles);
    if (locked) return locked;

    if (input.assertId !== undefined) {
      const asserted = await escalationService.claimAssertedByMetadata(
        input.assertId, input.key, input.value, claimUserId, input.durationMinutes,
        input.metadata, allowedRoles,
      );
      if (!asserted) return { status: 404, error: 'No pending escalation found for this metadata' };
      return { status: 200, data: asserted };
    }

    const result = await escalationService.claimByMetadata(
      input.key, input.value, claimUserId, input.durationMinutes,
      input.metadata, allowedRoles,
    );

    if (!result) {
      // No rows matched. Check if candidates existed (role mismatch vs no match).
      return { status: 404, error: 'No pending escalation found for this metadata' };
    }

    if (result.candidatesExist > 0 && !result.escalation) {
      return { status: 403, error: 'Escalation exists but your roles do not permit claiming it' };
    }

    return { status: 200, data: { escalation: result.escalation, isExtension: result.isExtension } };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/**
 * Resolve an escalation by metadata key-value pair.
 *
 * Single atomic query with signal guard:
 * - No signal_id → claim + resolve atomically in SQL. One query. Done.
 * - signal_id present → SQL returns the signal info without resolving.
 *   Caller signals the workflow; conditional resolves durably inside
 *   the workflow via ltResolveEscalation.
 *
 * Never does SELECT-then-UPDATE. The SQL CTE handles find + RBAC +
 * claim + resolve (or signal detection) in one round-trip.
 */
export async function resolveByMetadata(
  input: {
    key: string; value: FacetValue; resolverPayload: Record<string, any>; assignee?: string;
    metadata?: Record<string, any>; restrictRoles?: string[]; extraFacets?: Record<string, any>;
    /** Narrows the pick to a claim state; 'mine' is the resolver's live claim. */
    availability?: ScanAvailability;
    /** Resolves only this row, when it still matches every other condition. */
    assertId?: string;
  },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    if (!input.key || !hasFacetValue(input.value)) {
      return { status: 400, error: 'key and value are required' };
    }
    if (!input.resolverPayload) {
      return { status: 400, error: 'resolverPayload is required' };
    }
    if (input.assertId !== undefined && !isUuid(input.assertId)) {
      return { status: 404, error: 'No pending escalation found for this metadata, or insufficient role permissions' };
    }

    const resolved = await resolveAssignee(input.assignee, auth);
    if ('error' in resolved) return resolved.error;
    const resolveUserId = resolved.userId;

    // Write-scope folds into the atomic resolve SQL: global → no filter; otherwise
    // write_all roles match any item, write_self roles match only items assigned
    // to the resolver. A non-global caller cannot pass a foreign assignee, so the
    // self-branch (assigned_to = resolveUserId) is the caller's own items. An
    // optional caller restriction (expected queues) intersects with both arrays
    // inside the same SQL filter.
    const writeScope = await getEscalationWriteScope(auth.userId);
    const writeAllRoles = restrictScopeRoles(
      writeScope.allRoles, writeScope.global, input.restrictRoles,
    );
    const writeSelfRoles = writeScope.global
      ? (input.restrictRoles?.length ? [] : null)
      : restrictScopeRoles(writeScope.selfRoles, false, input.restrictRoles);
    const locked = await refuseLockedFacetsOnSelection(
      input.metadata, { ...input.extraFacets, [input.key]: input.value },
      writeAllRoles === null ? null : [...writeAllRoles, ...(writeSelfRoles ?? [])],
    );
    if (locked) return locked;

    // Schema enforcement rides the atomic statement: with the cached enforcing
    // set empty (the common case) the single-call behavior is unchanged. When
    // the picked row's role enforces, the statement returns the row WITHOUT
    // writing; the payload validates here, then a second asserted pass claims
    // + resolves the same row with pending re-checked inside the statement.
    const enforcing = await getEnforcingRoles();
    let outcome: Record<string, any> = stampResolution(input.metadata, auth);
    let result = await escalationService.resolveByMetadataAtomic(
      input.key, input.value, resolveUserId,
      input.resolverPayload, outcome, writeAllRoles, writeSelfRoles,
      enforcing.size > 0 ? [...enforcing] : null,
      input.assertId ?? null, input.extraFacets, input.availability,
    );

    if (result.outcome === 'validation_required' && result.row) {
      const { violation, facets } = await assessResolverPayload(result.row, input.resolverPayload, undefined, resolveUserId);
      if (violation) return validationFailure(violation);
      const lockedOnRow = await refuseLockedFacets({ ...input.metadata, ...facets }, [result.row]);
      if (lockedOnRow) return lockedOnRow;
      outcome = stampResolution({ ...input.metadata, ...facets }, auth);
      result = await escalationService.resolveByMetadataAtomic(
        input.key, input.value, resolveUserId,
        input.resolverPayload, outcome, writeAllRoles, writeSelfRoles,
        null, result.row.id, input.extraFacets, input.availability,
      );
      // The asserted row left pending between the two passes — a concurrent
      // resolution won the row; surface it as the conflict it is.
      if (result.outcome === 'not_found') {
        return { status: 409, error: 'A concurrent resolution is already in progress for this escalation' };
      }
    }

    if (result.outcome === 'not_found') {
      return { status: 404, error: 'No pending escalation found for this metadata, or insufficient role permissions' };
    }

    if (result.outcome === 'conflict') {
      return { status: 409, error: 'A concurrent resolution is already in progress for this escalation' };
    }

    if (result.outcome === 'resolved') {
      return { status: 200, data: { escalation: result.escalation } };
    }

    // Atomic conditional escalation (signal_key set) — SDK resolve atomically marks
    // resolved AND delivers the signal to the waiting condition(), resuming the workflow.
    if (result.signalKey) {
      const resolved = await escalationService.resolveEscalation(result.escalationId!, input.resolverPayload, outcome);
      if (!resolved) {
        return { status: 409, error: 'Escalation not available for resolution' };
      }
      return {
        status: 200,
        data: { signaled: true, escalationId: result.escalationId, workflowId: result.workflowId },
      };
    }

    // Legacy conditional escalation (metadata.signal_id set) — signal the workflow,
    // conditional interceptor resolves durably via ltResolveEscalation.
    const { createClient } = await import('../../workers');
    const client = createClient();
    const handle = await client.workflow.getHandle(
      result.taskQueue!,
      result.workflowType!,
      result.workflowId!,
    );
    await handle.signal(result.signalId!, {
      ...input.resolverPayload,
      $escalation_id: result.escalationId,
    });

    return {
      status: 200,
      data: { signaled: true, escalationId: result.escalationId, workflowId: result.workflowId },
    };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

