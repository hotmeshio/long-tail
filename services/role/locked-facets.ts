/**
 * Locked facets. A role lists metadata keys in `properties.locked_facets`;
 * once a row of that role carries one, no metadata patch may change its
 * value. Roles that declare none behave as before, and when no role declares
 * any, every check is one cached lookup.
 */
import { getPool } from '../../lib/db';
import { config } from '../../modules/config';
import { FACET_KEY } from '../escalation/facet-sql';
import { LIST_LOCKED_FACETS } from './sql';
import { ROLE_PROPERTY_KEYS } from './types';

export const LOCKED_FACETS_MAX = 32;

/** Values of LT_LOCKED_FACETS. */
export const LOCKED_FACET_MODES = {
  ENFORCE: 'enforce',
  REPORT_ONLY: 'report-only',
} as const;

let entry: { value: Map<string, string[]>; expiresAt: number } | null = null;

/** The problem with a `properties.locked_facets` value, or null when it is usable (or absent). */
export function lockedFacetsError(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const key = `properties.${ROLE_PROPERTY_KEYS.LOCKED_FACETS}`;
  if (!Array.isArray(value)) return `${key} must be an array of metadata keys`;
  if (value.length > LOCKED_FACETS_MAX) return `${key} holds at most ${LOCKED_FACETS_MAX} keys`;
  const bad = value.filter((k) => typeof k !== 'string' || !FACET_KEY.test(k));
  if (bad.length) return `${key} entries must be metadata keys (letters, digits, underscore)`;
  if (new Set(value).size !== value.length) return `${key} must not repeat a key`;
  return null;
}

/** The LT_LOCKED_FACETS mode. Throws on an unknown value. */
export function lockedFacetsMode(): string {
  const mode = config.LT_LOCKED_FACETS;
  const modes = Object.values(LOCKED_FACET_MODES) as string[];
  if (!modes.includes(mode)) {
    throw new Error(`LT_LOCKED_FACETS must be one of ${modes.join(', ')}; got "${mode}"`);
  }
  return mode;
}

/** Each role's locked facets, for roles that declare any. Cached under the role enforcement TTL. */
export async function getLockedFacets(): Promise<Map<string, string[]>> {
  const now = Date.now();
  if (entry && entry.expiresAt > now) return entry.value;
  const { rows } = await getPool().query(LIST_LOCKED_FACETS);
  const value = new Map<string, string[]>();
  for (const row of rows as Array<{ role: string; locked_facets: unknown }>) {
    if (lockedFacetsError(row.locked_facets)) continue;
    const keys = row.locked_facets as string[];
    if (keys.length) value.set(row.role, keys);
  }
  entry = { value, expiresAt: now + config.ROLE_ENFORCEMENT_CACHE_TTL_MS };
  return value;
}

/** Drop the cached map after a role write. */
export function invalidateLockedFacets(): void {
  entry = null;
}
