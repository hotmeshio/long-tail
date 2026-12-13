import { describe, it, expect } from 'vitest';
import type { EscalationChange } from '../escalation-refresh';
import { machineIndexAffected } from '../machine-refresh';

const change = (facets: Record<string, unknown> | null): EscalationChange =>
  ({ id: 'e1', verb: 'updated', roles: ['printer'], assignedTo: null, reassignedFrom: null, workflowId: null, facets });

describe('machineIndexAffected', () => {
  it('refreshes for a row that names a machine, by any of its machine facets', () => {
    expect(machineIndexAffected(change({ siteId: 's1', fleetId: 'printer', machineId: 'p1' }), {})).toBe(true);
    expect(machineIndexAffected(change({ siteId: 's1', lineId: 'printer', toMachine: 'p1' }), {})).toBe(true);
    expect(machineIndexAffected(change({ siteId: 's1', fromMachine: 'g1' }), {})).toBe(true);
  });

  it("skips a row that names no machine: an order's need, a person's queue", () => {
    expect(machineIndexAffected(change({ orderId: 'A-1', unitId: 'A-1-1' }), {})).toBe(false);
  });

  it('skips a machine on a site or fleet the tags rule out', () => {
    const row = change({ siteId: 's2', fleetId: 'gantry', machineId: 'g1' });
    expect(machineIndexAffected(row, { site: 's1' })).toBe(false);
    expect(machineIndexAffected(row, { fleet: 'printer' })).toBe(false);
    expect(machineIndexAffected(row, { site: 's2', fleet: 'gantry' })).toBe(true);
  });

  it('refreshes when the change carries no facets, since it cannot be ruled out', () => {
    expect(machineIndexAffected(change(null), { site: 's1' })).toBe(true);
  });
});
