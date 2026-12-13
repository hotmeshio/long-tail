/**
 * Where a watch row keeps its spec and running values: the spec in the
 * envelope, the running values on its newest item that carries them. Rows
 * parked before keep both in metadata, and are read from there.
 */

import type { LTEscalationRecord } from '../../api/types';

type Row = Pick<LTEscalationRecord, 'metadata'> & { envelope?: unknown };

const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

function envelopeOf(row: Row): Record<string, any> {
  const raw = row.envelope;
  if (isObject(raw)) return raw;
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The watch spec: the envelope's, else metadata's. */
export function watchSpecOf(row: Row): Record<string, unknown> {
  const spec = envelopeOf(row).watch ?? (row.metadata as Record<string, unknown> | null)?.watch;
  return isObject(spec) ? spec : {};
}

/** The running values: the newest item carrying them, else metadata's; undefined when neither does. */
export function watchValuesOf(row: Row): Record<string, unknown> | undefined {
  const items = envelopeOf(row).accumulate_items;
  if (isObject(items)) {
    const newest = Object.values(items)
      .filter((i): i is { at?: string; payload?: Record<string, unknown> } => isObject(i) && isObject(i.payload?.aggregate))
      .sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')))
      .pop();
    if (newest) return { ...(newest.payload!.aggregate as Record<string, unknown>) };
  }
  const legacy = (row.metadata as Record<string, unknown> | null)?.aggregate;
  return isObject(legacy) ? legacy : undefined;
}

export interface WatchItem {
  key: string;
  at: string | null;
  payload: Record<string, unknown>;
}

/** The items a watch has kept, newest first. */
export function watchItemsOf(row: Row): WatchItem[] {
  const items = envelopeOf(row).accumulate_items;
  if (!isObject(items)) return [];
  return Object.entries(items)
    .filter(([, i]) => isObject(i))
    .map(([key, i]) => ({ key, at: typeof i.at === 'string' ? i.at : null, payload: isObject(i.payload) ? i.payload : {} }))
    .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
}
