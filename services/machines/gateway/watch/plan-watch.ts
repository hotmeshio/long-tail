/**
 * Watch rows to gateway actions. A new watch row opens with a seed, the
 * machine as the gateway knows it, so `is` conditions can hold at once. A
 * watch bound to a job also reads that job's last event when the gateway
 * heard it before the row opened, so a machine that answers at once is still
 * heard. The
 * row stays unclaimed: the gateway adds and resolves as the machine, and a
 * person may resolve it from its form. Each message heard from the machine
 * after that passes through every watch open on it: taken as an item if the
 * watch takes its kind, folded into the aggregates, and checked against
 * `until` and `max`. An item carries the aggregates when they changed, and
 * the resolution returns them. A watch the line cannot serve is resolved at
 * once with the reason. Presence reaches a watch only when it changes, so a
 * machine's heartbeat is not an event to it.
 */

import { WATCH_KIND, WATCH_MATCH, WATCH_SEED, WATCH_STATE, type WatchResolution } from '../../watch';
import { machineById, machineRole, type LineDef } from '../../../../lib/machines/line';
import type { Envelope, ParsedTopic } from '../../../../lib/machines/protocol';
import type { EscalationEvent } from '../../../../lib/machines/transport';
import type { Action } from '../actions';
import { jobOwns } from '../jobs';
import type { GatewayState } from '../state';
import type { WatchTrack } from './book';
import { watchEventsOf, type WatchEvent } from './events';
import { itemFor } from './item';
import { seedPayload, updateView, type MachineView } from './machine-view';
import { reduceAggregates } from './reducers';
import { specRefusal } from './spec';
import { ITEM_AGGREGATE, metadataAggregate, watchSpecOf } from './spec-of';
import { conditionHolds, readsTime, type UntilContext } from './until';

const OPENING = ['created', 'claimed'];
const ENDING = ['resolved', 'cancelled', 'expired'];
const NOT_JOB: readonly string[] = [WATCH_KIND.ALARM, WATCH_KIND.PRESENCE];
/** `by` on a withdrawal the gateway gives, for a job the machine never took. */
const WITHDRAWN_BY_GATEWAY = 'gateway';

function refuse(rowId: string, machineId: string, reason: string): Action[] {
  const payload: WatchResolution = { machineId, matched: WATCH_MATCH.REFUSED, aggregate: {}, refused: true, reason };
  return [{ kind: 'resolve', rowId, payload }];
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

/** The machine's last job event when it names the job the watch is bound to: heard before the row opened. */
function heardForItsJob(w: WatchTrack, e: WatchEvent | undefined): WatchEvent | undefined {
  if (!e || !w.spec.jobId || typeof e.body.jobId !== 'string') return undefined;
  return jobOwns(w.spec.jobId, e.body.jobId) ? e : undefined;
}

/** The payload with the running values added when they changed since the last item that carried them. */
function withAggregate(w: WatchTrack, payload: Record<string, unknown>, always = false): Record<string, unknown> {
  const now = JSON.stringify(w.aggregate);
  if (!always && now === w.written) return payload;
  w.written = now;
  return { ...payload, [ITEM_AGGREGATE]: { ...w.aggregate } };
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
  const givenUp = held && ctx.event?.body.by === WITHDRAWN_BY_GATEWAY ? { code: ctx.event.body.code, reason: ctx.event.body.reason } : {};
  const payload: WatchResolution = { machineId: w.machineId, matched, aggregate: w.aggregate, ...givenUp };
  return [{ kind: 'resolve', rowId: w.id, payload }];
}

/** One event through one watch: taken, folded, checked. The resolve when it ended the watch. */
function readEvent(state: GatewayState, w: WatchTrack, e: WatchEvent, view: MachineView, actions: Action[], now: number): Action[] {
  w.aggregate = reduceAggregates(w.spec.aggregate, w.aggregate, e, state.reducers).aggregate;
  const take = w.spec.take?.[e.kind as keyof typeof w.spec.take];
  const item = take ? itemFor(take, e, state.progressStep) : null;
  if (item && !w.taken.has(item.itemKey)) {
    w.taken.add(item.itemKey);
    actions.push({ kind: 'accumulate', rowId: w.id, itemKey: item.itemKey, payload: withAggregate(w, item.payload) });
  }
  return ending(state, w, { event: e, view, aggregate: w.aggregate, ageMs: now - w.createdAt });
}

/**
 * Jobs a dispatch ended without: the machine refused them or said it does not
 * hold them. Each watch bound to one reads it as `withdrawn`, with the
 * handoff's error code and detail, so a workflow waiting on the job moves on
 * now. A job whose fate is unknown is not given, since the machine may still run it.
 */
export function planJobsWithdrawn(state: GatewayState, m: string, jobIds: string[], why: { code: string; reason: string }): Action[] {
  const view = state.watches.view(m);
  const now = Date.now();
  const at = new Date(now).toISOString();
  const actions: Action[] = [];
  for (const jobId of jobIds) {
    const e: WatchEvent = {
      kind: WATCH_KIND.WITHDRAWN, id: `withdrawn:${jobId}`, at, machineId: m,
      body: { event: WATCH_KIND.WITHDRAWN, jobId, by: WITHDRAWN_BY_GATEWAY, ...why, kind: WATCH_KIND.WITHDRAWN, at, machineId: m },
    };
    for (const w of state.watches.on(m)) {
      if (w.handoff || !w.spec.jobId || !jobOwns(w.spec.jobId, jobId) || !state.watches.firstRead(w, e.id)) continue;
      actions.push(...readEvent(state, w, e, view, actions, now));
    }
  }
  return actions;
}

export function planWatchRow(state: GatewayState, line: LineDef, event: EscalationEvent): Action[] {
  const id = event.escalationId;
  if (ENDING.includes(event.verb)) {
    state.watches.end(id);
    return [];
  }
  if (!OPENING.includes(event.verb) || state.watches.known(id)) return [];
  const md: Record<string, any> = event.data?.metadata ?? {};
  const spec = watchSpecOf(event.data);
  const refusal = lineRefusal(state, line, md.machineId, event.role, spec);
  if (refusal) {
    state.watches.end(id);
    return refuse(id, String(md.machineId), refusal);
  }
  const m: string = md.machineId;
  const created = Date.parse(event.data?.created_at);
  const w: WatchTrack = {
    id, machineId: m, spec: spec as WatchTrack['spec'], taken: new Set(), recent: [], createdAt: Number.isFinite(created) ? created : Date.now(), openedAt: Date.now(),
    aggregate: metadataAggregate(event.data),
  };
  state.watches.add(w);
  w.written = JSON.stringify(w.aggregate);
  const actions: Action[] = [];
  const view = state.watches.view(m);
  if (!w.taken.has(WATCH_SEED)) {
    if (view.lastJob && forItsJob(w, view.lastJob)) w.aggregate = reduceAggregates(w.spec.aggregate, w.aggregate, view.lastJob, state.reducers, true).aggregate;
    w.taken.add(WATCH_SEED);
    actions.push({ kind: 'accumulate', rowId: id, itemKey: WATCH_SEED, payload: withAggregate(w, seedPayload(view), true) });
  }
  const ctx: UntilContext = { view, aggregate: w.aggregate, ageMs: Date.now() - w.createdAt };
  const heard = heardForItsJob(w, view.lastJob);
  if (!heard) return [...actions, ...ending(state, w, ctx)];
  if (heard.id) state.watches.firstRead(w, heard.id);
  const take = w.spec.take?.[heard.kind as keyof typeof w.spec.take];
  const item = take ? itemFor(take, heard, state.progressStep) : null;
  if (item && !w.taken.has(item.itemKey)) {
    w.taken.add(item.itemKey);
    actions.push({ kind: 'accumulate', rowId: id, itemKey: item.itemKey, payload: withAggregate(w, item.payload) });
  }
  const ended = ending(state, w, { ...ctx, event: heard });
  return [...actions, ...(ended.length ? ended : ending(state, w, ctx))];
}

/** One message from machine `m`, through every watch open on it. */
/** A presence event is news only when it changes what the gateway knew; a heartbeat repeats it. */
function presenceChanged(e: WatchEvent, wasOnline: boolean | undefined): boolean {
  if (e.kind !== WATCH_KIND.PRESENCE) return true;
  return wasOnline === undefined || (e.body.state === WATCH_STATE.ONLINE) !== wasOnline;
}

export function planWatchEvents(state: GatewayState, m: string, parsed: ParsedTopic, env: Envelope | null): Action[] {
  const view = state.watches.view(m);
  const wasOnline = view.online;
  const heard = watchEventsOf(parsed, env);
  updateView(view, parsed, env, heard);
  const events = heard.filter((e) => presenceChanged(e, wasOnline));
  const now = Date.now();
  const heardAt = new Map(events.map((e) => [e.id, state.watches.firstHeard(m, e.id, now)]));
  const actions: Action[] = [];
  for (const w of state.watches.on(m)) {
    let ended: Action[] = [];
    for (const e of events) {
      if (heardAt.get(e.id)! < w.openedAt || !state.watches.firstRead(w, e.id) || !forItsJob(w, e)) continue;
      ended = readEvent(state, w, e, view, actions, now);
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
