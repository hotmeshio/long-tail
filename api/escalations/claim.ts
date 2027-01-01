import * as escalationService from '../../services/escalation';

import {
  assertWriteAccess, assertQueueManageAccess, ensureRoleMembership, getEscalationWriteScope, resolveAssignee,
  type ProvisionIfAbsent,
} from './helpers';
import { restrictScopeRoles } from './metadata';
import { refuseSignalTarget } from './stored-invocation';
import { patchTouchesLockedFacets, refuseLockedFacets } from './locked-facets';
import { readingError } from './reading';
import { ESCALATION_READING_KEYS, type LTReleaseReading } from '../../types/escalation';
import type { LTApiResult, LTApiAuth } from '../../types/sdk';

/**
 * Claim a pending escalation for the authenticated user.
 *
 * Sets `assigned_to` and `assigned_until` on the escalation (soft lock).
 * Non-superadmin users must hold the escalation's role. Publishes a
 * `escalation.claimed` event.
 *
 * With `assignee` or `metadata`, the claim is one guarded statement over the
 * caller's write-all roles: the row is claimed for the assignee (the caller
 * when omitted) and the metadata merges in the same write.
 *
 * @param input.id — escalation UUID
 * @param input.durationMinutes — claim duration (default: 30)
 * @param input.assignee — external id of the user the claim is for
 * @param input.metadata — facets merged into the row as it is claimed
 * @param auth — authenticated user context
 * @returns `{ status: 200, data: { escalation, isExtension } }` or 403/404/409
 */
export async function claimEscalation(
  input: {
    id: string;
    durationMinutes?: number;
    assignee?: string;
    metadata?: Record<string, any>;
    provisionIfAbsent?: ProvisionIfAbsent;
  },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    const { id, durationMinutes, provisionIfAbsent } = input;

    if (input.assignee !== undefined || input.metadata !== undefined) {
      const { assigneeId: _assigneeId, ...claimed } = await claimForAssignee(input, auth);
      return claimed;
    }

    const escalation = await escalationService.getEscalation(id);
    if (!escalation) {
      return { status: 404, error: 'Escalation not found' };
    }

    // Write-scope gate: write_all may claim any item in the role; write_self may
    // only (re)claim an item already assigned to them (extension); read-only and
    // non-members are denied. Global access bypasses.
    const writeDenied = await assertWriteAccess(auth.userId, escalation);
    if (writeDenied) {
      // Unhappy path: a global caller may JIT-provision their own role membership
      // (ensureRoleMembership requires global authority, so this no-ops otherwise).
      const provisioned = await ensureRoleMembership(
        auth.userId, escalation.role, auth.userId, provisionIfAbsent,
      );
      if (!provisioned) return writeDenied;
    }

    const result = await escalationService.claimEscalation(id, auth.userId, durationMinutes);
    if (!result) {
      return { status: 409, error: 'Escalation not available for claim' };
    }

    return { status: 200, data: result };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/**
 * Claim one row by id for an assignee in a single guarded statement. Returns
 * the resolved assignee id beside the result so a caller can release the hold.
 */
export async function claimForAssignee(
  input: {
    id: string;
    durationMinutes?: number;
    assignee?: string;
    metadata?: Record<string, any>;
    provisionIfAbsent?: ProvisionIfAbsent;
  },
  auth: LTApiAuth,
): Promise<LTApiResult & { assigneeId?: string }> {
  const signalTarget = refuseSignalTarget(input.metadata);
  if (signalTarget) return signalTarget;
  if (await patchTouchesLockedFacets(input.metadata)) {
    const row = await escalationService.getEscalation(input.id);
    const locked = row ? await refuseLockedFacets(input.metadata, [row]) : null;
    if (locked) return locked;
  }
  const resolved = await resolveAssignee(input.assignee, auth, input.provisionIfAbsent);
  if ('error' in resolved) return resolved.error;
  const writeScope = await getEscalationWriteScope(auth.userId);
  const allowedRoles = restrictScopeRoles(writeScope.allRoles, writeScope.global);
  const result = await escalationService.claimAssertedById(
    input.id, resolved.userId, input.durationMinutes, input.metadata, allowedRoles,
  );
  if (!result) return { status: 409, error: 'Escalation not available for claim', assigneeId: resolved.userId };
  return { status: 200, data: result, assigneeId: resolved.userId };
}

/**
 * Release a claimed escalation back to the pool.
 *
 * Only the user who holds the claim can release it. Publishes a
 * `escalation.released` event unless `quiet` — the identical release with no
 * event, for bookkeeping releases that are not lifecycle transitions.
 *
 * With `reading`, what the releaser read stays on the row as
 * `metadata.reading`, written in the same statement as the release.
 *
 * @param input.id — escalation UUID
 * @param input.quiet — suppress the `released` event (default: loud)
 * @param input.reading — `{ payload?, evidence?, note? }` kept on the row
 * @param auth — authenticated user context
 * @returns `{ status: 200, data: { escalation } }` or 409
 */
export async function releaseEscalation(
  input: { id: string; quiet?: boolean; reading?: LTReleaseReading },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    if (input.reading !== undefined) {
      const problem = readingError(input.reading);
      if (problem) return { status: 400, error: problem };
    }
    const escalation = await escalationService.getEscalation(input.id);
    if (!escalation) return { status: 404, error: 'Escalation not found' };

    // Releasing returns the item to the pool — a queue-management verb. A
    // self-scope owner cannot release (it would forfeit access to their own item).
    const manageDenied = await assertQueueManageAccess(auth.userId, escalation.role);
    if (manageDenied) return manageDenied;

    let result;
    if (input.reading !== undefined) {
      const locked = await refuseLockedFacets({ [ESCALATION_READING_KEYS.READING]: input.reading }, [escalation]);
      if (locked) return locked;
      result = await escalationService.releaseWithReading(input.id, auth.userId, input.reading, {
        quiet: input.quiet === true,
      });
    } else {
      result = await escalationService.releaseEscalation(input.id, auth.userId, {
        quiet: input.quiet === true,
      });
    }
    if (!result) {
      return { status: 409, error: 'Escalation not found or not claimed by you' };
    }

    return { status: 200, data: { escalation: result } };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}
