/**
 * A watch's aggregates: each folds the events of one kind into a value. The
 * built-ins cover latest, first, max, min, count and sum; a reducer the
 * deployment registers by name covers anything else, as code it owns.
 */

import { NUMERIC_REDUCERS, WATCH_REDUCER, type WatchAggregate } from '../../watch';
import { matchesWhen, pathOf } from './fields';
import type { WatchEvent } from './events';

/** A deployment's own reducer: the value so far, this event's value, and the event. */
export type NamedReducer = (prev: unknown, value: unknown, event: Record<string, any>) => unknown;

/** Reducers that hold for a state as well as a stream, so a seed may set them. */
const LEVEL_REDUCERS: readonly string[] = [WATCH_REDUCER.LATEST, WATCH_REDUCER.FIRST, WATCH_REDUCER.MAX, WATCH_REDUCER.MIN];
const BUILT_IN: ReadonlySet<string> = new Set(Object.values(WATCH_REDUCER));

function builtIn(reduce: string, prev: unknown, value: unknown): unknown {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  const p = typeof prev === 'number' ? prev : undefined;
  switch (reduce) {
    case WATCH_REDUCER.LATEST: return value;
    case WATCH_REDUCER.FIRST: return prev === undefined ? value : prev;
    case WATCH_REDUCER.MAX: return n === undefined ? prev : p === undefined ? n : Math.max(p, n);
    case WATCH_REDUCER.MIN: return n === undefined ? prev : p === undefined ? n : Math.min(p, n);
    case WATCH_REDUCER.COUNT: return (p ?? 0) + 1;
    case WATCH_REDUCER.SUM: return n === undefined ? prev : (p ?? 0) + n;
    default: return prev;
  }
}

/**
 * The aggregates after `event`, and whether any changed. `levelOnly` (a seed)
 * applies only the reducers that read a state, so nothing is counted twice.
 */
export function reduceAggregates(
  specs: Record<string, WatchAggregate> | undefined, current: Record<string, unknown>, event: WatchEvent,
  named: Readonly<Record<string, NamedReducer>>, levelOnly = false,
): { aggregate: Record<string, unknown>; changed: boolean } {
  const aggregate = { ...current };
  let changed = false;
  for (const [name, spec] of Object.entries(specs ?? {})) {
    const [kind, ...path] = spec.from.split('.');
    if (kind !== event.kind || !matchesWhen(event.body, spec.when)) continue;
    if (levelOnly && !LEVEL_REDUCERS.includes(spec.reduce)) continue;
    const value = path.length ? pathOf(event.body, path.join('.')) : event.body;
    if (value === undefined && spec.reduce !== WATCH_REDUCER.COUNT) continue;
    if (NUMERIC_REDUCERS.includes(spec.reduce) && typeof value !== 'number') continue;
    let next: unknown;
    if (BUILT_IN.has(spec.reduce)) next = builtIn(spec.reduce, aggregate[name], value);
    else {
      try {
        next = named[spec.reduce]?.(aggregate[name], value, event.body);
      } catch {
        continue;
      }
    }
    if (next === undefined || Object.is(next, aggregate[name])) continue;
    aggregate[name] = next;
    changed = true;
  }
  return { aggregate, changed };
}
