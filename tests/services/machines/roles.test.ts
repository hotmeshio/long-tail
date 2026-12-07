import { describe, it, expect } from 'vitest';

import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { machineRoleConfigs, withMachineRoles } from '../../../services/machines/roles';
import { orderRolesByParent } from '../../../services/role/apply-order';

describe('machine line roles', () => {
  it('chains the station roles in route order into exit, with the operator beside them', () => {
    const roles = machineRoleConfigs(DEMO_FLEET);
    expect(roles.map((r) => r.role)).toEqual(['line-bond', 'line-trim', 'line-inspect', 'line-operator', 'line-exit', 'line-quality']);
    expect(roles.map((r) => r.parent_role)).toEqual([undefined, 'line-bond', 'line-trim', undefined, 'line-inspect', undefined]);
    expect(roles.find((r) => r.role === 'line-exit')?.upstream_roles).toEqual(['line-operator']);
  });

  it('declares a role after every role it names, so the list applies in order', () => {
    const seen = new Set<string>();
    for (const cfg of machineRoleConfigs(DEMO_FLEET)) {
      for (const named of [cfg.parent_role, ...(cfg.upstream_roles ?? [])]) if (named) expect(seen.has(named)).toBe(true);
      seen.add(cfg.role);
    }
  });

  it('enforces the form on the operator and quality roles, which people answer', () => {
    expect(machineRoleConfigs(DEMO_FLEET).filter((r) => r.enforce_schema).map((r) => r.role)).toEqual(['line-operator', 'line-quality']);
    expect(machineRoleConfigs({ ...DEMO_FLEET, roles: { quality: 'qa' } }).map((r) => r.role)).toContain('qa');
  });

  it('keeps every role the host declared and adds only the missing ones, once across lines', () => {
    const host = [{ role: 'line-exit', title: 'Quality inspection' }];
    const second = { ...DEMO_FLEET, lineId: 'line-2' };
    const merged = withMachineRoles(host, [DEMO_FLEET, second]);
    expect(merged.filter((r) => r.role === 'line-exit')).toEqual(host);
    expect(merged.map((r) => r.role).filter((r) => r === 'line-bond')).toHaveLength(1);
    expect(merged).toHaveLength(6);
  });

  it('apply in an order where each role exists before a role that names it', () => {
    const ordered = orderRolesByParent(withMachineRoles([], [DEMO_FLEET])).map((r) => r.role);
    for (const cfg of machineRoleConfigs(DEMO_FLEET)) {
      for (const named of [cfg.parent_role, ...(cfg.upstream_roles ?? [])].filter(Boolean) as string[]) {
        expect(ordered.indexOf(named), `${named} before ${cfg.role}`).toBeLessThan(ordered.indexOf(cfg.role));
      }
    }
  });
});
