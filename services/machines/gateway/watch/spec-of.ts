/**
 * Where a row keeps its watch and running values. A watch row or handoff
 * carries its spec in the envelope and its running values on its items;
 * rows parked before that keep both in metadata, and are read from there.
 */

import { WATCH_ENVELOPE_KEY } from '../../contracts';
import type { WatchSpec } from '../../watch';

/** The item payload field a watch's running values ride on. */
export const ITEM_AGGREGATE = 'aggregate';

type Row = { metadata?: Record<string, any> | null; envelope?: unknown } | null | undefined;

function isObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function envelopeOf(row: Row): Record<string, any> {
  const raw = row?.envelope;
  if (isObject(raw)) return raw;
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The row's watch spec: the envelope's, else metadata's; undefined when it carries none. */
export function watchSpecOf(row: Row): WatchSpec | undefined {
  return envelopeOf(row)[WATCH_ENVELOPE_KEY] ?? row?.metadata?.watch ?? undefined;
}

/** Running values a row parked before items carried them keeps in metadata. */
export function metadataAggregate(row: Row): Record<string, unknown> {
  const agg = row?.metadata?.aggregate;
  return isObject(agg) ? { ...agg } : {};
}

/** The running values on the newest item that carries them; undefined when none does. */
export function lastItemAggregate(items: Array<{ payload?: Record<string, any> }>): Record<string, unknown> | undefined {
  for (let at = items.length - 1; at >= 0; at--) {
    const agg = items[at].payload?.[ITEM_AGGREGATE];
    if (isObject(agg)) return { ...agg };
  }
  return undefined;
}
