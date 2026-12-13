/**
 * One machine's facts: read it as the registry holds it now, and change its
 * line, description or attributes in place.
 */

import { Router } from '../lib/http';
import { isTopicLevel } from '../lib/machines/protocol/topics';
import { requireAdmin, requireRoleManager } from '../modules/auth';
import { getMachineSurface } from '../modules/machines';
import { FleetOwnedByCode, NoSuchFleet, NoSuchMachine, machineOf, updateMachine } from '../services/machines/fleet-machines';
import { BadMachineChange } from '../services/machines/machine-change';
import { LineVersionConflict } from '../services/machines/registry';

const router = Router();

const NO_LINES = 'no machine lines are declared';

/** The machine a path names, when every token could name one at all. */
function pathMachine(req: { params: Record<string, string | string[]> }): { siteId: string; fleetId: string; machineId: string } | null {
  const { siteId, lineId, machineId } = req.params as Record<string, string>;
  return isTopicLevel(siteId) && isTopicLevel(lineId) && isTopicLevel(machineId) ? { siteId, fleetId: lineId, machineId } : null;
}

/** Postgres errors carry a SQLSTATE code; a refusal from the fleet's rules does not. */
function isDatabaseError(err: unknown): boolean {
  return typeof (err as { code?: unknown } | null)?.code === 'string';
}

router.get('/lines/:siteId/:lineId/machines/:machineId', requireRoleManager, async (req, res) => {
  const named = pathMachine(req);
  const record = named ? await machineOf(named.siteId, named.fleetId, named.machineId) : null;
  if (!record) {
    res.status(404).json({ error: 'no such machine' });
    return;
  }
  res.json(record);
});

router.patch('/lines/:siteId/:lineId/machines/:machineId', requireAdmin, async (req, res) => {
  const surface = getMachineSurface();
  if (!surface) {
    res.status(404).json({ error: NO_LINES });
    return;
  }
  const named = pathMachine(req);
  if (!named) {
    res.status(404).json({ error: 'no such machine' });
    return;
  }
  const version = req.body?.version;
  if (version !== undefined && !(Number.isInteger(version) && version >= 1)) {
    res.status(400).json({ error: 'version must be a whole number of at least 1' });
    return;
  }
  try {
    const out = await updateMachine(surface, named.siteId, named.fleetId, named.machineId, req.body?.change, version);
    res.json({ machine: out.machine, version: out.line.version, changed: out.changed });
  } catch (err) {
    if (err instanceof NoSuchFleet || err instanceof NoSuchMachine) res.status(404).json({ error: err.message });
    else if (err instanceof LineVersionConflict || err instanceof FleetOwnedByCode) res.status(409).json({ error: err.message });
    else if (err instanceof BadMachineChange) res.status(400).json({ error: err.message });
    else if (isDatabaseError(err)) res.status(500).json({ error: 'the change could not be saved' });
    else res.status(422).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

export default router;
