/**
 * An in-memory Long Tail for the machine gateway: escalation rows with the
 * claim / accumulate / resolve / create verbs, each publishing the lifecycle
 * event Long Tail publishes, plus helpers that play the unit workflow and the
 * people (exit, operator).
 */

import type { CreateRowInput } from '../gateway/actions';
import { VERB_OUTCOME, type CreatedRow, type LineEscalations, type RowItem, type VerbResult } from '../gateway/escalations';
import { REQUEST_ITEM, ROW_TYPE, type HandoffFacets } from '../contracts';
import type { MemoryEscalationFeed } from '../../../lib/machines/transport';
import { until } from './wait';
import type { EndedRowQuery, OpenRowQuery } from '../rows';

/** The account the fleet's verbs run as. */
export const FLEET = 'fleet';

export interface FakeRow {
  id: string;
  type: string;
  subtype?: string;
  role: string;
  description?: string;
  status: 'pending' | 'resolved' | 'cancelled' | 'expired';
  assigned_to?: string;
  metadata: Record<string, any>;
  items: { itemKey: string; payload: any; actor: string }[];
  resolver_payload?: Record<string, any>;
  resolved_by?: string;
  envelope?: string;
  escalation_payload?: string;
  created_at?: string;
}

export interface Call { verb: string; id: string; payload?: any }

export class FakeLongTail implements LineEscalations {
  readonly rows = new Map<string, FakeRow>();
  readonly calls: Call[] = [];
  /** Rows by the key they were created under, as Long Tail's unique signal key keeps them. */
  private readonly keyed = new Map<string, string>();
  private seq = 0;
  /** Resolved row ids, oldest resolve first. */
  private failing = new Map<string, number>();

  /** The next `times` calls of `verb` fail as a Long Tail outage would (5xx). */
  failNext(verb: 'claim' | 'accumulate' | 'resolve' | 'create', times = 1): void {
    this.failing.set(verb, times);
  }

  /** Roles the fleet's account holds, when narrowed; a row outside them reads as not found, as Long Tail's RBAC answers. */
  fleetRoles?: Set<string>;

  private hidden(row: FakeRow | undefined): boolean {
    return !!row && !!this.fleetRoles && !this.fleetRoles.has(row.role);
  }

  private outage(verb: string): void {
    const left = this.failing.get(verb) ?? 0;
    if (left <= 0) return;
    this.failing.set(verb, left - 1);
    throw new Error(`Long Tail unavailable (${verb})`);
  }

  constructor(private readonly feed: MemoryEscalationFeed) {}

  private emit(row: FakeRow, verb: string, extra: Record<string, any> = {}): void {
    this.feed.emit({
      type: `system.escalation.${row.role}.${row.id}.${verb}`, escalationId: row.id, role: row.role,
      data: { id: row.id, type: row.type, subtype: row.subtype, role: row.role, status: row.status, assigned_to: row.assigned_to, metadata: row.metadata, ...extra },
    });
  }

  private add(input: Omit<FakeRow, 'id' | 'status' | 'items'>): FakeRow {
    const row: FakeRow = { ...input, id: `e${++this.seq}`, status: 'pending', items: [], created_at: new Date().toISOString() };
    this.rows.set(row.id, row);
    this.emit(row, 'created');
    return row;
  }

  /** What the unit workflow's conditionalAccumulator does: park a handoff row. */
  park(role: string, facets: HandoffFacets, envelope?: Record<string, any>): FakeRow {
    return this.add({ type: ROW_TYPE.HANDOFF, role, metadata: { ...facets }, ...(envelope ? { envelope: JSON.stringify(envelope) } : {}) });
  }

  /** Park any row, as a host workflow parks its own; the envelope is stored serialized, as Long Tail keeps it. */
  parkRow(input: { type: string; role: string; subtype?: string; metadata: Record<string, any>; envelope?: Record<string, any> | string }): FakeRow {
    const { envelope, ...fields } = input;
    return this.add({
      ...fields, metadata: { ...input.metadata },
      ...(envelope ? { envelope: typeof envelope === 'string' ? envelope : JSON.stringify(envelope) } : {}),
    });
  }

  /** A person resolving a row on the dashboard. */
  personResolves(id: string, payload: Record<string, any>, person = 'person-1'): void {
    const row = this.rows.get(id)!;
    row.status = 'resolved';
    row.resolver_payload = payload;
    row.resolved_by = person;
    this.emit(row, 'resolved', { resolved_by: person });
  }

  /** A person or the workflow cancelling the row. */
  cancel(id: string): void {
    const row = this.rows.get(id)!;
    row.status = 'cancelled';
    this.emit(row, 'cancelled');
  }

  /** The row's timeout firing (conditional `timeout`). */
  expire(id: string): void {
    const row = this.rows.get(id)!;
    row.status = 'expired';
    this.emit(row, 'expired');
  }

  async claim(id: string): Promise<VerbResult> {
    this.outage('claim');
    this.calls.push({ verb: 'claim', id });
    const row = this.rows.get(id);
    if (!row || row.status !== 'pending') return { outcome: VERB_OUTCOME.ALREADY };
    row.assigned_to = FLEET;
    this.emit(row, 'claimed');
    return { outcome: VERB_OUTCOME.DONE };
  }

  async accumulate(id: string, itemKey: string, payload: Record<string, any>, metadata?: Record<string, any>): Promise<VerbResult> {
    this.outage('accumulate');
    this.calls.push({ verb: 'accumulate', id, payload: { itemKey, ...payload } });
    if (this.hidden(this.rows.get(id))) return { outcome: VERB_OUTCOME.ALREADY, status: 404 };
    return this.addItem(FLEET, id, itemKey, payload, metadata);
  }

  private addItem(actor: string, id: string, itemKey: string, payload: Record<string, any>, metadata?: Record<string, any>): VerbResult {
    const row = this.rows.get(id);
    if (!row || row.status !== 'pending') return { outcome: VERB_OUTCOME.ALREADY };
    if (row.items.some((i) => i.itemKey === itemKey)) return { outcome: VERB_OUTCOME.ALREADY };
    row.items.push({ itemKey, payload, actor });
    if (metadata) row.metadata = { ...row.metadata, ...metadata };
    this.emit(row, 'updated');
    return { outcome: VERB_OUTCOME.DONE, itemKeys: row.items.map((i) => i.itemKey) };
  }

  async resolve(id: string, payload: Record<string, any>): Promise<VerbResult> {
    this.outage('resolve');
    this.calls.push({ verb: 'resolve', id, payload });
    const row = this.rows.get(id);
    if (!row || row.status !== 'pending') return { outcome: VERB_OUTCOME.ALREADY };
    // Long Tail refuses a resolve by id while someone else holds a live claim (409).
    if (row.assigned_to && row.assigned_to !== FLEET) return { outcome: VERB_OUTCOME.ALREADY, detail: 'claimed by another' };
    row.status = 'resolved';
    row.resolver_payload = payload;
    row.resolved_by = FLEET;
    this.emit(row, 'resolved', { resolved_by: FLEET });
    return { outcome: VERB_OUTCOME.DONE };
  }

  async create(input: CreateRowInput): Promise<CreatedRow> {
    this.outage('create');
    this.calls.push({ verb: 'create', id: input.signal_key ?? '', payload: input });
    const held = input.signal_key ? this.rows.get(this.keyed.get(input.signal_key) ?? '') : undefined;
    const { signal_key: key, accumulate: _accumulate, ...fields } = input;
    const row = held ?? this.add({ ...fields });
    if (key && !held) this.keyed.set(key, row.id);
    return { id: row.id, status: row.status, created_at: row.created_at };
  }

  /** An answerer adding the answer to a machine-request row, as a workflow or a person would. */
  async answer(id: string, args: Record<string, unknown>, actor = 'answerer-1', op?: string): Promise<VerbResult> {
    return this.addItem(actor, id, REQUEST_ITEM.ANSWER, { args, ...(op ? { op } : {}) });
  }

  async itemKeys(id: string): Promise<string[]> {
    return (this.rows.get(id)?.items ?? []).map((i) => i.itemKey);
  }

  async items(id: string): Promise<RowItem[]> {
    return (this.rows.get(id)?.items ?? []).map((i) => ({ itemKey: i.itemKey, payload: i.payload, actor: i.actor }));
  }

  async get(id: string): Promise<Record<string, any> | null> {
    const row = this.rows.get(id);
    if (!row || this.hidden(row)) return null;
    return {
      id: row.id, type: row.type, subtype: row.subtype, role: row.role, status: row.status,
      assigned_to: row.assigned_to ?? null, resolved_by: row.resolved_by ?? null, metadata: { ...row.metadata }, created_at: row.created_at ?? null,
      envelope: row.envelope ?? '{}',
      // Stored serialized, as Long Tail returns it.
      resolver_payload: row.resolver_payload ? JSON.stringify(row.resolver_payload) : null,
    };
  }

  async listOpen(query: OpenRowQuery): Promise<Record<string, any>[]> {
    return [...this.rows.values()]
      .filter((r) => r.status === 'pending' && (!query.type || r.type === query.type) && (!query.role || r.role === query.role))
      .map((r) => ({
        id: r.id, type: r.type, subtype: r.subtype, role: r.role, status: r.status, assigned_to: r.assigned_to ?? null, metadata: r.metadata,
        created_at: r.created_at ?? null,
        // Long Tail lists envelopes only when asked.
        ...(query.include === 'envelope' ? { envelope: r.envelope ?? '{}' } : {}),
      }));
  }

  async listEnded(query: EndedRowQuery): Promise<Record<string, any>[]> {
    const fits = (r: FakeRow) => (!query.type || r.type === query.type) && (!query.role || r.role === query.role)
      && Object.entries(query.facets ?? {}).every(([k, v]) => r.metadata[k] === v);
    return [...this.rows.values()].reverse()
      .filter((r) => r.status === 'resolved' && fits(r))
      .slice(0, query.limit)
      .map((r) => ({
        id: r.id, type: r.type, subtype: r.subtype, role: r.role, status: r.status, metadata: r.metadata, created_at: r.created_at ?? null,
        resolver_payload: r.resolver_payload ? JSON.stringify(r.resolver_payload) : null,
      }));
  }

  ofType(type: string): FakeRow[] {
    return [...this.rows.values()].filter((r) => r.type === type);
  }

  ended(id: string, ms = 1_000): Promise<FakeRow> {
    return until(() => {
      const row = this.rows.get(id);
      return row && row.status !== 'pending' ? row : undefined;
    }, ms);
  }
}
