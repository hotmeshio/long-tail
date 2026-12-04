/**
 * Watch rows to gateway actions. A new watch row is claimed as its machine
 * and opens with a seed, the machine as the gateway knows it, so `is`
 * conditions can hold at once. Each message heard from the machine after
 * that passes through every watch open on it: taken as an item if the watch
 * takes its kind, folded into the aggregates, and checked against `until`
 * and `max`. Aggregates are written beside each item and returned on
 * resolve. A watch the line cannot serve is resolved at once with the reason.
 */

import { WATCH_KIND, WATCH_MATCH, WATCH_SEED, type WatchResolution } from '../../watch';
import { machineById, machineRole, type LineDef } from '../../../../lib/machines/line';
import type { Envelope, ParsedTopic } from '../../../../lib/machines/protocol';
import type { EscalationEvent } from '../../../../lib/machines/transport';
import { CONTROLLER, type Action } from '../actions';
import { jobOwns } from '../jobs';
import type { GatewayState } from '../state';
import type { WatchTrack } from './book';
import { watchEventsOf, type WatchEvent } from './events';
import { itemFor } from './item';
import { seedPayload, updateView } from './machine-view';
import { reduceAggregates } from './reducers';
import { specRefusal } from './spec';
import { conditionHolds, readsTime, type UntilContext } from './until';

const OPENING = ['created', 'claimed'];
const ENDING = ['resolved', 'cancelled', 'expired'];
const NOT_JOB: readonly string[] = [WATCH_KIND.ALARM, WATCH_KIND.PRESENCE];

function refuse(rowId: string, machineId: string, reason: string): Action[] {
  const payload: WatchResolution = { machineId, matched: WATCH_MATCH.REFUSED, aggregate: {}, refused: true, reason };
  return [{ kind: 'resolve', as: CONTROLLER, rowId, payload }];
}

/** Why this line cannot serve the watch; null when it can. */
function lineRefusal(state: GatewayState, line: LineDef, machineId: unknown, role: string, spec: unknown): string | null {
  const machine = typeof machineId === 'string' ? line.machines.find((m) => m.machineId === machineId) : undefined;
  if (!machine) return `${String(machineId)} is not on ${line.siteId}/${line.lineId}`;
  const own = machineRole(machineById(line, machine.machineId));
  if (role !== own) return `watches for ${machine.machineId} are parked on ${own}, not ${role}`;
  return specRefusal(spec, state.watchVocabulary, new Set(Object.keys(state.reducers)));
}

/** Whether a job event belongs to the job the watch is bound to; one naming no job does, as lifecycle notes read it. */
function forItsJob(w: WatchTrack, e: WatchEvent): boolean {
  if (!w.spec.jobId || NOT_JOB.includes(e.kind) || typeof e.body.jobId !== 'string') return true;
  return jobOwns(w.spec.jobId, e.body.jobId);
}

function itemCount(w: WatchTrack): number {
  return w.taken.size - (w.taken.has(WATCH_SEED) ? 1 : 0);
}

/** The resolve, when the watch's `until` or `max` now holds; the watch ends with it. */
function ending(state: GatewayState, w: WatchTrack, ctx: UntilContext): Action[] {
  const held = w.spec.until ? conditionHolds(w.spec.until, ctx) : null;
  const matched = held ?? (w.spec.max && itemCount(w) >= w.spec.max ? WATCH_MATCH.MAX : null);
  if (!matched) return [];
  state.watches.end(w.id);
  const payload: WatchResolution = { machineId: w.machineId, matched, aggregate: w.aggregate };
  return [{ kind: 'resolve', as: w.machineId, rowId: w.id, payload }];
}

export function planWatchRow(state: GatewayState, line: LineDef, event: EscalationEvent): Action[] {
  const id = event.escalationId;
  if (ENDING.includes(event.verb)) {
    state.watches.end(id);
    return [];
  }
  if (!OPENING.includes(event.verb) || state.watches.known(id)) return [];
  const md: Record<string, any> = event.data?.metadata ?? {};
  const refusal = lineRefusal(state, line, md.machineId, event.role, md.watch);
  if (refusal) {
    state.watches.end(id);
    return refuse(id, String(md.machineId), refusal);
  }
  const m: string = md.machineId;
  const created = Date.parse(event.data?.created_at);
  const w: WatchTrack = {
    id, machineId: m, spec: md.watch, taken: new Set(), recent: [], createdAt: Number.isFinite(created) ? created : Date.now(), openedAt: Date.now(),
    aggregate: md.aggregate && typeof md.aggregate === 'object' ? { ...md.aggregate } : {},
  };
  state.watches.add(w);
  const actions: Action[] = event.data?.assigned_to ? [] : [{ kind: 'claim', as: m, rowId: id }];
  const view = state.watches.view(m);
  if (!w.taken.has(WATCH_SEED)) {
    if (view.lastJob && forItsJob(w, view.lastJob)) w.aggregate = reduceAggregates(w.spec.aggregate, w.aggregate, view.lastJob, state.reducers, true).aggregate;
    w.taken.add(WATCH_SEED);
    actions.push({ kind: 'accumulate', as: m, rowId: id, itemKey: WATCH_SEED, payload: seedPayload(view), metadata: { aggregate: w.aggregate } });
  }
  return [...actions, ...ending(state, w, { view, aggregate: w.aggregate, ageMs: Date.now() - w.createdAt })];
}

/** One message from machine `m`, through every watch open on it. */
export function planWatchEvents(state: GatewayState, m: string, parsed: ParsedTopic, env: Envelope | null): Action[] {
  const events = watchEventsOf(parsed, env);
  const view = state.watches.view(m);
  updateView(view, parsed, env, events);
  const now = Date.now();
  const heardAt = new Map(events.map((e) => [e.id, state.watches.firstHeard(m, e.id, now)]));
  const actions: Action[] = [];
  for (const w of state.watches.on(m)) {
    let ended: Action[] = [];
    for (const e of events) {
      if (heardAt.get(e.id)! < w.openedAt || !state.watches.firstRead(w, e.id) || !forItsJob(w, e)) continue;
      w.aggregate = reduceAggregates(w.spec.aggregate, w.aggregate, e, state.reducers).aggregate;
      const take = w.spec.take?.[e.kind as keyof typeof w.spec.take];
      const item = take ? itemFor(take, e, state.progressStep) : null;
      if (item && !w.taken.has(item.itemKey)) {
        w.taken.add(item.itemKey);
        actions.push({ kind: 'accumulate', as: m, rowId: w.id, itemKey: item.itemKey, payload: item.payload, metadata: { aggregate: w.aggregate } });
      }
      ended = ending(state, w, { event: e, view, aggregate: w.aggregate, ageMs: now - w.createdAt });
      if (ended.length) break;
    }
    if (!ended.length) ended = ending(state, w, { view, aggregate: w.aggregate, ageMs: now - w.createdAt });
    actions.push(...ended);
  }
  return actions;
}

/** Watches whose `after` has come, as of `now`. */
export function planWatchDeadlines(state: GatewayState, now = Date.now()): Action[] {
  return state.watches.all()
    .filter((w) => readsTime(w.spec.until))
    .flatMap((w) => ending(state, w, { view: state.watches.view(w.machineId), aggregate: w.aggregate, ageMs: now - w.createdAt }));
}
