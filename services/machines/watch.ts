/**
 * Watches: a workflow listens to a machine without waking for every message.
 * It parks a machine-watch row naming what it wants, and the line gateway,
 * which hears every message, does the rest: it adds the events the watch
 * takes as items, keeps its aggregates current, and resolves the row when
 * its `until` holds. The spec is data, so it is the same on any engine.
 *
 *   take       which events become items, under what key, keeping which fields
 *   aggregate  running values, kept on the items and returned on resolve
 *   until      what wakes the workflow: an event after the watch opens, or its
 *              job's last event heard before (`on`),
 *              a state true now (`is`), an aggregate, or a time (`after`)
 */

import { JOB_EVENT } from '../../lib/machines/protocol/constants';
import { ROW_TYPE, WATCH_ENVELOPE_KEY } from './contracts';
import type { CommandTarget } from './commands';

/** What a watch can take: each job event, a progress that names a stage, an alarm raised or cleared, presence. */
export const WATCH_KIND = { ...JOB_EVENT, STAGE: 'stage', ALARM: 'alarm', PRESENCE: 'presence' } as const;
export type WatchKind = typeof WATCH_KIND[keyof typeof WATCH_KIND];
export const WATCH_KINDS: readonly string[] = Object.values(WATCH_KIND);

export const WATCH_REDUCER = { LATEST: 'latest', FIRST: 'first', MAX: 'max', MIN: 'min', COUNT: 'count', SUM: 'sum' } as const;
export const WATCH_REDUCERS: readonly string[] = Object.values(WATCH_REDUCER);
/** Reducers that read a number, so their `from` names a field. */
export const NUMERIC_REDUCERS: readonly string[] = [WATCH_REDUCER.MAX, WATCH_REDUCER.MIN, WATCH_REDUCER.SUM];

/** The derived field an alarm or presence event carries: raised or cleared, online or offline. */
export const WATCH_STATE = { RAISED: 'raised', CLEARED: 'cleared', ONLINE: 'online', OFFLINE: 'offline' } as const;

/** The item every watch opens with: the machine as the gateway knows it at that moment. */
export const WATCH_SEED = 'seed';

/** `matched` on a watch resolved for a reason other than a condition. */
export const WATCH_MATCH = { MAX: 'max', REFUSED: 'refused' } as const;

/** A field equal to a value, or one of several. */
export type WatchWhen = Record<string, string | number | boolean | null | Array<string | number | boolean | null>>;

export interface WatchTake {
  /**
   * The item key, with fields in braces: `progress:{step}`, `alarm:{alarmId}:{state}`.
   * A key is added once, so it decides what counts as new. Each kind has a default.
   */
  key?: string;
  /** The fields the item keeps, as dot paths (`detail.layer`); the whole event when left out. */
  keep?: string[];
  /** Only events whose fields match. */
  when?: WatchWhen;
  /** Progress only: take one item each time the percent crosses another step. The line's progress step by default. */
  step?: number;
}

export interface WatchAggregate {
  /** A kind, or a kind and a field: `alarm`, `progress.percent`, `progress.detail.bedC`. */
  from: string;
  /** A built-in reducer, or one the codec names in `reducers`. */
  reduce: string;
  /** Only events whose fields match. */
  when?: WatchWhen;
}

/** A state the machine is in now, as the gateway knows it. */
export interface WatchState {
  alarm?: 'raised' | 'none';
  presence?: 'online' | 'offline';
  ready?: boolean;
  /** The machine's last job event is one of these. */
  lastEvent?: string | string[];
}

export type WatchComparison = { aggregate: string } & Partial<Record<'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'ne', number | string | boolean>>;

export type WatchCondition =
  | { on: string | string[]; when?: WatchWhen }
  | { is: WatchState }
  | WatchComparison
  | { after: string | number }
  | { any: WatchCondition[] }
  | { all: WatchCondition[] };

export interface WatchSpec {
  take?: Partial<Record<WatchKind, WatchTake>>;
  aggregate?: Record<string, WatchAggregate>;
  until?: WatchCondition;
  /** Resolve once the watch has taken this many items (the seed not counted). */
  max?: number;
  /** Only job events for this job; alarms and presence still count. */
  jobId?: string;
}

/** What a watch resolves with. A person who resolves the row from its form leaves `matched` unset. */
export interface WatchResolution extends Record<string, unknown> {
  machineId: string;
  /** The condition that held (`on:finished`, `is:alarm=raised`, `aggregate:alarms>=1`, `after:6h`), or `max`, or `refused`. */
  matched: string;
  aggregate: Record<string, unknown>;
  refused?: boolean;
  reason?: string;
  /** Set when the gateway gave the watch's job up before the machine took it: the handoff's error code, with `reason` its detail. */
  code?: string;
}

/** An item's payload: the fields kept, and the kind it came from. */
export type WatchItem = Record<string, unknown> & { kind: string };

/**
 * A job's milestones as a take: its start, each progress step, each named
 * stage, and every alarm raised and cleared while it runs. A handoff's
 * `metadata.watch` starts from it and changes what it needs.
 */
export function lifecycleTake(step = 25): WatchSpec['take'] {
  const job = ['unitId', 'jobId', 'percent', 'remainingSec', 'stage', 'at', 'detail'];
  return {
    started: { key: 'started:{unitId}', keep: ['unitId', 'jobId', 'at'] },
    progress: { key: 'progress:{unitId}:{step}', step, keep: [...job.slice(0, 2), 'step', ...job.slice(2)] },
    stage: { key: 'stage:{unitId}:{stage}', keep: job },
    alarm: { key: 'alarm:{alarmId}:{state}:{raisedAt}' },
  };
}

const DURATION = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/;
const UNIT_MS: Record<string, number> = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** A duration in ms: a number, or `500ms`, `30s`, `15m`, `6h`, `1d`. Null when it is neither. */
export function durationMs(d: unknown): number | null {
  if (typeof d === 'number') return Number.isFinite(d) && d > 0 ? d : null;
  const m = typeof d === 'string' ? DURATION.exec(d.trim()) : null;
  return m ? Number(m[1]) * UNIT_MS[m[2]] : null;
}

/** The fields a key template names: `progress:{unitId}:{step}` → `['unitId', 'step']`. */
export function templateFields(template: string): string[] {
  return [...template.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]);
}

const COMPARATORS = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne'];

function isObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function conditionRefusal(c: unknown, aggregates: Set<string>, at: string): string | null {
  if (!isObject(c)) return `${at} is not a condition`;
  if ('any' in c || 'all' in c) {
    const list = c.any ?? c.all;
    if (!Array.isArray(list) || !list.length) return `${at}: any and all take a list of conditions`;
    for (const [i, inner] of list.entries()) {
      const why = conditionRefusal(inner, aggregates, `${at}.${'any' in c ? 'any' : 'all'}[${i}]`);
      if (why) return why;
    }
    return null;
  }
  if ('on' in c) {
    const kinds = Array.isArray(c.on) ? c.on : [c.on];
    const bad = kinds.find((k) => !WATCH_KINDS.includes(k));
    return kinds.length && bad === undefined ? null : `${at}.on names ${String(bad ?? 'nothing')}; one of ${WATCH_KINDS.join(', ')}`;
  }
  if ('is' in c) return isObject(c.is) && Object.keys(c.is).length ? null : `${at}.is names no state`;
  if ('after' in c) return durationMs(c.after) ? null : `${at}.after is not a duration (30s, 15m, 6h)`;
  if ('aggregate' in c) {
    if (!aggregates.has(c.aggregate)) return `${at} compares ${c.aggregate}, which the watch does not aggregate`;
    return COMPARATORS.some((k) => k in c) ? null : `${at} compares nothing; one of ${COMPARATORS.join(', ')}`;
  }
  return `${at} is not a condition: on, is, aggregate, after, any or all`;
}

/** Why a spec is malformed, without knowing the line; null when it is well formed. */
export function watchShapeRefusal(spec: unknown): string | null {
  if (!isObject(spec)) return 'a watch spec is an object';
  for (const [kind, take] of Object.entries(spec.take ?? {})) {
    if (!WATCH_KINDS.includes(kind)) return `take names ${kind}; one of ${WATCH_KINDS.join(', ')}`;
    if (!isObject(take)) return `take.${kind} is not an object`;
    if (take.key !== undefined && (typeof take.key !== 'string' || !take.key)) return `take.${kind}.key is not a template`;
    if (take.keep !== undefined && (!Array.isArray(take.keep) || take.keep.some((p: unknown) => typeof p !== 'string' || !p))) return `take.${kind}.keep is not a list of fields`;
    if (take.step !== undefined && (kind !== WATCH_KIND.PROGRESS || !(take.step > 0 && take.step < 100))) return `take.${kind}.step is a percent between 0 and 100, on progress only`;
  }
  for (const [name, agg] of Object.entries(spec.aggregate ?? {})) {
    if (!isObject(agg) || typeof agg.from !== 'string' || typeof agg.reduce !== 'string') return `aggregate.${name} needs from and reduce`;
    if (!WATCH_KINDS.includes(agg.from.split('.')[0])) return `aggregate.${name}.from names ${agg.from.split('.')[0]}; one of ${WATCH_KINDS.join(', ')}`;
    if (NUMERIC_REDUCERS.includes(agg.reduce) && !agg.from.includes('.')) return `aggregate.${name}: ${agg.reduce} reads a field; name one (${agg.from}.percent)`;
  }
  if (spec.until !== undefined) {
    const why = conditionRefusal(spec.until, new Set(Object.keys(spec.aggregate ?? {})), 'until');
    if (why) return why;
  }
  if (spec.max !== undefined && !(Number.isInteger(spec.max) && spec.max > 0)) return 'max is a whole number above 0';
  if (spec.jobId !== undefined && (typeof spec.jobId !== 'string' || !spec.jobId)) return 'jobId is not a job id';
  if (!spec.take && !spec.until && !spec.max) return 'a watch takes nothing and never ends: give it take, until or max';
  return null;
}

/**
 * The row that watches a machine: pass it to conditionalAccumulator() with
 * `accumulate: {}`. The spec rides the envelope and metadata keeps only the
 * machine's facets. Throws on a malformed spec, so the mistake surfaces at
 * the line that wrote it; the gateway refuses fields the line's codec does
 * not report.
 */
export function machineWatch(target: CommandTarget, spec: WatchSpec, description?: string) {
  const refusal = watchShapeRefusal(spec);
  if (refusal) throw new Error(`machineWatch(${target.machineId}): ${refusal}`);
  return {
    role: target.role,
    type: ROW_TYPE.MACHINE_WATCH,
    description: description ?? `${target.machineId} is watched`,
    priority: 3,
    metadata: { siteId: target.siteId, lineId: target.lineId, fleetId: target.lineId, machineId: target.machineId } as Record<string, unknown>,
    envelope: { [WATCH_ENVELOPE_KEY]: spec } as Record<string, unknown>,
  };
}
