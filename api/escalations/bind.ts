import * as escalationService from '../../services/escalation';
import type { LTApiResult, LTApiAuth } from '../../types/sdk';

import { claimForAssignee } from './claim';
import { resolveBySignalKey } from './resolve';

export const BIND_HOLD_MINUTES = 5;

export const BIND_MISS = {
  NEED_TAKEN: 'need-taken',
  OFFER_GONE: 'offer-gone',
} as const;

/** Resolve statuses that mean the offer is no longer there to take. */
const OFFER_GONE_STATUSES = new Set([404, 409]);

export interface BindInput {
  /** The row that waits for a provider. */
  need: { id: string; holdMinutes?: number; metadata?: Record<string, any> };
  /** The provider's row, resolved with the payload plus the need's id. */
  offer: { signalKey: string; payload: Record<string, any> };
  /** External id of the provider the need is held for. */
  assignee: string;
}

/**
 * Match a need to an offer in two guarded writes: hold the need for the
 * provider, then resolve the provider's offer with the need's id. Each write
 * is one statement that only one caller wins, and a lost second write gives
 * the hold back without an event.
 *
 * @returns `{ bound: true, need, offer }`, or `{ bound: false, reason }` when
 * another caller holds the need or the offer is no longer pending.
 */
export async function bindEscalations(input: BindInput, auth: LTApiAuth): Promise<LTApiResult> {
  try {
    const { need, offer, assignee } = input;
    if (!need?.id) return { status: 400, error: 'need.id is required' };
    if (!offer?.signalKey) return { status: 400, error: 'offer.signalKey is required' };
    if (!offer.payload || typeof offer.payload !== 'object') return { status: 400, error: 'offer.payload is required' };
    if (!assignee) return { status: 400, error: 'assignee is required' };

    // 1. Hold the need for the provider.
    const held = await claimForAssignee(
      { id: need.id, durationMinutes: need.holdMinutes ?? BIND_HOLD_MINUTES, assignee, metadata: need.metadata },
      auth,
    );
    if (held.status === 409 || (held.status === 200 && held.data.isExtension)) {
      return { status: 200, data: { bound: false, reason: BIND_MISS.NEED_TAKEN } };
    }
    if (held.status !== 200) return { status: held.status, error: held.error };

    // 2. Resolve the offer with the need's id.
    const resolved = await resolveBySignalKey(
      { signalKey: offer.signalKey, resolverPayload: { ...offer.payload, needId: need.id } },
      auth,
    );
    if (resolved.status === 200) {
      return { status: 200, data: { bound: true, need: held.data.escalation, offer: resolved.data } };
    }

    // 3. The offer did not resolve: give the hold back.
    await escalationService.releaseEscalation(need.id, held.assigneeId as string, { quiet: true });
    if (OFFER_GONE_STATUSES.has(resolved.status)) {
      return { status: 200, data: { bound: false, reason: BIND_MISS.OFFER_GONE } };
    }
    return resolved;
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}
