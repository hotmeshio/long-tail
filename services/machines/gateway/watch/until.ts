/**
 * When a watch wakes its workflow. `on` holds for an event after the watch
 * opened; `is` for a state true now, so it can hold the moment a watch opens;
 * a comparison for an aggregate; `after` once the watch is that old. What
 * held is returned as a label, the resolution's `matched`.
 */

import { WATCH_STATE, durationMs, type WatchCondition, type WatchState } from '../../watch';
import { matchesWhen } from './fields';
import type { WatchEvent } from './events';
import type { MachineView } from './machine-view';

export interface UntilContext {
  /** The event being read; absent when only states, aggregates and time are checked. */
  event?: WatchEvent;
  view: MachineView;
  aggregate: Record<string, unknown>;
  /** How long the watch has been open (ms). */
  ageMs: number;
}

const SYMBOL = { gt: '>', gte: '>=', lt: '<', lte: '<=', eq: '=', ne: '!=' } as const;
type Comparator = keyof typeof SYMBOL;

function compare(op: Comparator, value: unknown, want: unknown): boolean {
  switch (op) {
    case 'eq': return value === want;
    case 'ne': return value !== want;
    default: {
      if (typeof value !== 'number' || typeof want !== 'number') return false;
      return op === 'gt' ? value > want : op === 'gte' ? value >= want : op === 'lt' ? value < want : value <= want;
    }
  }
}

function stateHolds(key: string, want: unknown, view: MachineView): boolean {
  switch (key) {
    case 'alarm': return want === WATCH_STATE.RAISED ? view.alarms.size > 0 : view.alarms.size === 0;
    case 'presence': return view.online !== undefined && view.online === (want === WATCH_STATE.ONLINE);
    case 'ready': return view.ready === want;
    case 'lastEvent': return (Array.isArray(want) ? want : [want]).includes(view.lastEvent);
    default: return false;
  }
}

/** The label of what holds, or null. */
export function conditionHolds(c: WatchCondition, ctx: UntilContext): string | null {
  if ('any' in c) {
    for (const inner of c.any) {
      const held = conditionHolds(inner, ctx);
      if (held) return held;
    }
    return null;
  }
  if ('all' in c) {
    const held = c.all.map((inner) => conditionHolds(inner, ctx));
    return held.every(Boolean) ? held.join('&') : null;
  }
  if ('on' in c) {
    const kinds = Array.isArray(c.on) ? c.on : [c.on];
    return ctx.event && kinds.includes(ctx.event.kind) && matchesWhen(ctx.event.body, c.when) ? `on:${ctx.event.kind}` : null;
  }
  if ('is' in c) {
    const entries = Object.entries(c.is as WatchState);
    if (!entries.every(([k, v]) => stateHolds(k, v, ctx.view))) return null;
    return `is:${entries.map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('|') : v}`).join(',')}`;
  }
  if ('after' in c) {
    const ms = durationMs(c.after);
    return ms !== null && ctx.ageMs >= ms ? `after:${c.after}` : null;
  }
  if ('aggregate' in c) {
    const value = ctx.aggregate[c.aggregate];
    const ops = (Object.keys(SYMBOL) as Comparator[]).filter((op) => op in c);
    if (!ops.length || !ops.every((op) => compare(op, value, c[op]))) return null;
    return `aggregate:${ops.map((op) => `${c.aggregate}${SYMBOL[op]}${c[op]}`).join(',')}`;
  }
  return null;
}

/** Whether a condition waits on time, so the gateway's sweep must check it. */
export function readsTime(c: WatchCondition | undefined): boolean {
  if (!c) return false;
  if ('any' in c) return c.any.some(readsTime);
  if ('all' in c) return c.all.some(readsTime);
  return 'after' in c;
}
