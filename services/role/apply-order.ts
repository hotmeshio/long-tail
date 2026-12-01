/**
 * The order declared roles are applied in. A role names other roles in its
 * `parent_role`, `upstream_roles` and `escalation_targets`, and each of those
 * must exist before the role that names it, so they come first; otherwise the
 * declaration order stands. A role outside the list is taken to exist.
 */

interface RoleReferences {
  role: string;
  parent_role?: string | null;
  upstream_roles?: readonly string[] | null;
  escalation_targets?: readonly string[] | null;
}

/**
 * Roles ordered so every role a declaration names comes before it. A cycle of
 * parent_role throws, naming the roles in it; a cycle through upstream roles
 * or escalation targets does not.
 */
export function orderRolesByParent<T extends RoleReferences>(roles: readonly T[]): T[] {
  const byName = new Map(roles.map((r) => [r.role, r]));
  const ordered: T[] = [];
  const done = new Set<string>();
  const started = new Set<string>();
  // The chain of parent_role links being followed, for naming a cycle.
  let parents: string[] = [];
  const visit = (r: T, viaParent: boolean): void => {
    if (done.has(r.role)) return;
    const at = parents.indexOf(r.role);
    if (viaParent && at >= 0) throw new Error(`roles form a parent_role cycle: ${[...parents.slice(at), r.role].join(' → ')}`);
    if (started.has(r.role)) return;
    started.add(r.role);
    parents.push(r.role);
    const parent = r.parent_role ? byName.get(r.parent_role) : undefined;
    if (parent) visit(parent, true);
    const chain = parents;
    for (const name of [...(r.upstream_roles ?? []), ...(r.escalation_targets ?? [])]) {
      const named = byName.get(name);
      // A named role starts a parent chain of its own.
      parents = [];
      if (named) visit(named, false);
    }
    parents = chain;
    parents.pop();
    done.add(r.role);
    ordered.push(r);
  };
  for (const r of roles) visit(r, false);
  return ordered;
}
