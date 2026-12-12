import type { EscalationChange } from './escalation-refresh';

/** The facets that tie an escalation to a machine, as the machine index counts it. */
const MACHINE_FACETS = ['machineId', 'toMachine', 'fromMachine'] as const;

/**
 * Whether one escalation change can move the machine index the page shows.
 * Skipped only when it provably cannot: the row names no machine, or it names
 * a site or fleet the page's tags rule out. A change that carries no facets is
 * uncertain, so it refreshes.
 */
export function machineIndexAffected(change: EscalationChange, tags: Record<string, string>): boolean {
  const facets = change.facets;
  if (!facets) return true;
  if (!MACHINE_FACETS.some((key) => facets[key] != null)) return false;
  const site = facets.siteId;
  const fleet = facets.fleetId ?? facets.lineId;
  if (tags.site && site != null && String(site) !== tags.site) return false;
  if (tags.fleet && fleet != null && String(fleet) !== tags.fleet) return false;
  return true;
}
