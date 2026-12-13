/**
 * The workflow each fleet provisions its machines with, as code declares it
 * (`FleetDef.provision`). Every replica boots with the same declaration, so
 * the map lives in memory and the registry never holds it.
 */

let provisions: Record<string, string> = {};

/** Boot: the fleets' provisioning workflows, keyed `site/fleet`. */
export function registerFleetProvisions(declared: Record<string, string>): void {
  provisions = { ...declared };
}

/** The workflow that provisions the fleet's machines, or null when code names none. */
export function fleetProvision(siteId: string, fleetId: string): string | null {
  return provisions[`${siteId}/${fleetId}`] ?? null;
}
