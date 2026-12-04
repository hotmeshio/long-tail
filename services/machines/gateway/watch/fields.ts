/** Reading an event's fields by dot path, and matching a watch's `when`. */

import type { WatchWhen } from '../../watch';

/** The value at a dot path (`detail.layer`); undefined when any step is missing. */
export function pathOf(body: unknown, path: string): unknown {
  let at: unknown = body;
  for (const step of path.split('.')) {
    if (!at || typeof at !== 'object') return undefined;
    at = (at as Record<string, unknown>)[step];
  }
  return at;
}

/** Only the fields named, at their paths. */
export function pick(body: Record<string, any>, paths: readonly string[]): Record<string, unknown> {
  const out: Record<string, any> = {};
  for (const path of paths) {
    const value = pathOf(body, path);
    if (value === undefined) continue;
    const steps = path.split('.');
    let into = out;
    for (const step of steps.slice(0, -1)) into = into[step] ??= {};
    into[steps[steps.length - 1]] = value;
  }
  return out;
}

/** Whether every field `when` names equals its value, or one of its values. */
export function matchesWhen(body: Record<string, any>, when?: WatchWhen): boolean {
  if (!when) return true;
  return Object.entries(when).every(([path, want]) => {
    const value = pathOf(body, path);
    return Array.isArray(want) ? want.includes(value as never) : value === want;
  });
}
