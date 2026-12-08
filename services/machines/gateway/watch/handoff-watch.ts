/**
 * A handoff that names its own items: a watch with `take` and `aggregate`,
 * in the envelope (or `metadata.watch` on rows parked before). Its machine's events for its job are read by the same engine
 * as a watch row, in place of the lifecycle notes, and written to the
 * handoff as the machine. Its arrivals, its resolution and everything else
 * about it are unchanged, so a handoff watch has no `until` or `max` and
 * cannot take the items that resolve it.
 */

import { itemKeys } from '../../contracts';
import { WATCH_KIND, type WatchSpec } from '../../watch';
import type { Action } from '../actions';
import type { GatewayState, HandoffRow } from '../state';
import { defaultKey } from './item';
import { specRefusal } from './spec';
import { metadataAggregate, watchSpecOf } from './spec-of';

/** The item a handoff gets when its watch cannot be served, with the reason. */
export const HANDOFF_WATCH_REFUSED = 'watch-refused';

const RESOLVING_KINDS: readonly string[] = [WATCH_KIND.ARRIVED, WATCH_KIND.RELEASED];
const RESOLVING_PREFIXES = [itemKeys.arrived(''), itemKeys.released('')];

/** Why a handoff cannot carry this watch; null when it can. */
export function handoffWatchRefusal(state: GatewayState, spec: Record<string, any>): string | null {
  if (spec?.until !== undefined || spec?.max !== undefined) return 'a handoff ends on its arrivals: its watch takes and aggregates, with no until or max';
  for (const [kind, take] of Object.entries(spec?.take ?? {})) {
    if (RESOLVING_KINDS.includes(kind)) return `a handoff's ${kind} items resolve it; its watch cannot take them`;
    const key = (take as { key?: string })?.key ?? defaultKey(kind);
    if (RESOLVING_PREFIXES.some((p) => key.startsWith(p))) return `take.${kind}.key ${key} is a key that resolves the handoff`;
  }
  return specRefusal(spec, state.watchVocabulary, new Set(Object.keys(state.reducers)));
}

/** Track a handoff into a machine on this line that carries a watch; the refusal item when it cannot be served. */
export function watchHandoff(state: GatewayState, row: HandoffRow, data: Record<string, any> | undefined): Action[] {
  const spec = watchSpecOf(data);
  if (!spec || !row.toMachine) return [];
  row.watched = true;
  if (row.capped || state.watches.known(row.id)) return [];
  const refusal = handoffWatchRefusal(state, spec as Record<string, any>);
  if (refusal) {
    state.watches.end(row.id);
    return [{ kind: 'accumulate', rowId: row.id, itemKey: HANDOFF_WATCH_REFUSED, payload: { reason: refusal } }];
  }
  const own: WatchSpec = { take: spec.take, aggregate: spec.aggregate, ...(row.jobId ? { jobId: row.jobId } : {}) };
  state.watches.add({
    id: row.id, machineId: row.toMachine, spec: own, taken: new Set(), recent: [], handoff: true,
    aggregate: metadataAggregate(data),
    createdAt: row.createdAt ?? Date.now(), openedAt: Date.now(),
  });
  const track = state.watches.get(row.id);
  if (track) track.written = JSON.stringify(track.aggregate);
  return [];
}
