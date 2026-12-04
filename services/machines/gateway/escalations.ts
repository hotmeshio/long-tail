/**
 * The escalation verbs the gateway performs, as an interface so the executor
 * runs the same against Long Tail over HTTP or an in-memory fake. Outcomes
 * the gateway treats as done (the row already ended, or the claim is already
 * held) are not errors: replays and races land there.
 */

import { CLAIM_EXPIRED_OUTCOME } from '../../../modules/defaults';
import type { EndedRowQuery, OpenRowQuery } from '../rows';
import type { Actor, CreateRowInput } from './actions';

export const VERB_OUTCOME = {
  DONE: 'done',
  /** 404, or 409 because the row already ended: nothing left to do. */
  ALREADY: 'already',
  /** 422: the payload does not satisfy the role's form schema. */
  INVALID: 'invalid',
} as const;
export type VerbOutcome = typeof VERB_OUTCOME[keyof typeof VERB_OUTCOME];

export interface VerbResult {
  outcome: VerbOutcome;
  detail?: string;
  /** The HTTP status behind an `already` or `invalid` outcome. */
  status?: number;
  /** Refused because the actor's own claim lapsed. */
  expired?: boolean;
  /** After an accumulate: the item keys the row now holds, when the response carries them. */
  itemKeys?: string[];
}

export interface RowItem {
  itemKey: string;
  payload: Record<string, any>;
  /** Who added the item, when Long Tail recorded it. */
  actor?: string;
}

/** A created row, or the row that already held the create's key. */
export interface CreatedRow {
  id: string;
  status?: string;
  created_at?: string;
}

export interface LineEscalations {
  claim(as: Actor, id: string): Promise<VerbResult>;
  /** `metadata` is merged (shallow) into the row's metadata in the same statement as the item. */
  accumulate(as: Actor, id: string, itemKey: string, payload: Record<string, any>, metadata?: Record<string, any>): Promise<VerbResult>;
  resolve(as: Actor, id: string, payload: Record<string, any>): Promise<VerbResult>;
  create(as: Actor, input: CreateRowInput): Promise<CreatedRow>;
  /** The item keys an accumulator row holds. */
  itemKeys(id: string): Promise<string[]>;
  /** The items an accumulator row holds, with their payloads. */
  items(id: string): Promise<RowItem[]>;
  /** The stored row, as the controller sees it; null when it does not exist or the controller may not read it. */
  get(id: string): Promise<Record<string, any> | null>;
  /** Every pending row matching each given field, oldest first, in the projection escalation events carry. */
  listOpen(query: OpenRowQuery): Promise<Record<string, any>[]>;
  /** The most recently created resolved rows matching the query, newest first, with their resolver payloads. */
  listEnded(query: EndedRowQuery): Promise<Record<string, any>[]>;
}

/**
 * The list query for resolved rows, newest created first, as the escalation API takes it.
 * Creation order reads the (status, created_at) index and stops at `limit`, however long the line's history.
 */
export function endedListQuery(query: EndedRowQuery): Record<string, unknown> {
  const { facets, limit, ...fields } = query;
  return {
    ...fields, status: 'resolved', limit, offset: 0,
    facets: facets ?? {}, orderBy: [{ field: 'created_at', direction: 'desc' }],
  };
}

/** A resolver payload as the list returns it: parsed, or serialized as Long Tail stores it. */
export function resolverPayloadOf(row: Record<string, any>): Record<string, any> {
  const v = row.resolver_payload;
  if (typeof v !== 'string') return v && typeof v === 'object' ? v : {};
  try {
    return JSON.parse(v) ?? {};
  } catch {
    return {};
  }
}

/** Rows per page when reading open rows back. */
export const OPEN_PAGE = 500;

/** Read every page of `page(offset)`, oldest first, until a short page. */
export async function readAllPages(page: (offset: number) => Promise<Record<string, any>[]>): Promise<Record<string, any>[]> {
  const rows: Record<string, any>[] = [];
  for (let offset = 0; ; offset += OPEN_PAGE) {
    const batch = await page(offset);
    rows.push(...batch);
    if (batch.length < OPEN_PAGE) return rows;
  }
}

/** Map an HTTP status to a verb outcome; anything else is a real failure. */
/** A verb refused because the actor's own claim lapsed, as on a watch open longer than the claim. */
export function isClaimExpired(body: unknown): boolean {
  return !!body && typeof body === 'object' && (body as { outcome?: unknown }).outcome === CLAIM_EXPIRED_OUTCOME;
}

export function verbOutcomeOf(status: number): VerbOutcome | null {
  if (status >= 200 && status < 300) return VERB_OUTCOME.DONE;
  if (status === 404 || status === 409) return VERB_OUTCOME.ALREADY;
  if (status === 422) return VERB_OUTCOME.INVALID;
  return null;
}
