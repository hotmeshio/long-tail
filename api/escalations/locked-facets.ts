import { isDeepStrictEqual } from 'util';

import { loggerRegistry } from '../../lib/logger';
import { getLockedFacets, lockedFacetsMode, LOCKED_FACET_MODES } from '../../services/role/locked-facets';
import { LT_ERROR_CODES } from '../../types/validation';
import type { LTApiResult } from '../../types/sdk';

/** A row a metadata patch merges into. */
export interface LockedFacetTarget {
  id?: string;
  role?: string | null;
  metadata?: Record<string, any> | null;
}

/**
 * Whether the patch names a key some role locks. A by-id surface that has
 * not loaded its row checks this first, so it reads the row only when a
 * locked key is in play.
 */
export async function patchTouchesLockedFacets(patch: Record<string, any> | undefined): Promise<boolean> {
  if (!patch || typeof patch !== 'object') return false;
  const locked = await getLockedFacets();
  for (const keys of locked.values()) {
    if (keys.some((key) => patch[key] !== undefined)) return true;
  }
  return false;
}

/**
 * Why this patch may not merge into these rows, or null. A key the row's role
 * locks may carry only the value the row already has; a row that lacks the
 * key takes it.
 */
export async function refuseLockedFacets(
  patch: Record<string, any> | undefined,
  rows: LockedFacetTarget[],
): Promise<LTApiResult | null> {
  if (!patch || typeof patch !== 'object') return null;
  const locked = await getLockedFacets();
  if (locked.size === 0) return null;
  for (const row of rows) {
    const keys = row.role ? locked.get(row.role) : undefined;
    if (!keys) continue;
    const current = row.metadata ?? {};
    for (const key of keys) {
      if (patch[key] === undefined || current[key] === undefined) continue;
      if (!isDeepStrictEqual(current[key], patch[key])) return refusal(key, row.role!, row.id);
    }
  }
  return null;
}

/**
 * Why this patch may not merge into a row the write picks by facet, or null.
 * The row is unknown until the statement runs, so a key locked on any role
 * the write can reach must be pinned by the selection to the same value.
 * `roles` null means every role.
 */
export async function refuseLockedFacetsOnSelection(
  patch: Record<string, any> | undefined,
  pinned: Record<string, unknown>,
  roles: string[] | null,
): Promise<LTApiResult | null> {
  if (!patch || typeof patch !== 'object') return null;
  const locked = await getLockedFacets();
  for (const [role, keys] of locked) {
    if (roles && !roles.includes(role)) continue;
    for (const key of keys) {
      if (patch[key] === undefined) continue;
      if (pinned[key] !== undefined && isDeepStrictEqual(pinned[key], patch[key])) continue;
      return refusal(key, role);
    }
  }
  return null;
}

/** The 422 naming the key, or null with a warning under report-only. */
function refusal(key: string, role: string, id?: string): LTApiResult | null {
  const error = `metadata.${key} is locked on role "${role}" and cannot change`;
  if (lockedFacetsMode() === LOCKED_FACET_MODES.REPORT_ONLY) {
    loggerRegistry.warn(`[lt-escalation] locked facet (report-only): ${error}${id ? ` (escalation ${id})` : ''}`);
    return null;
  }
  const code = LT_ERROR_CODES.LOCKED_FACET;
  return { status: 422, error, code, data: { error, code, key, role } };
}
