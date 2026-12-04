/**
 * LineEscalations backed by the escalation API functions in process: the same
 * calls the HTTP routes make, run as the user each actor maps to.
 */

import * as escalationApi from '../../../api/escalations';
import { isUuid } from '../../../lib/uuid';
import type { Actor, CreateRowInput } from './actions';
import { OPEN_PAGE, VERB_OUTCOME, endedListQuery, isClaimExpired, readAllPages, verbOutcomeOf, type CreatedRow, type LineEscalations, type RowItem, type VerbResult } from './escalations';
import { CONTROLLER } from './actions';
import type { LTApiResult } from '../../../types/sdk';
import type { EndedRowQuery, OpenRowQuery } from '../rows';

/** A row that was never given items (one parked by hand) answers 400; it holds none. */
const NO_ITEMS_STATUS = 400;

export class ApiLineEscalations implements LineEscalations {
  constructor(private readonly userFor: (as: Actor) => string) {}

  private auth(as: Actor) {
    return { userId: this.userFor(as) };
  }

  private verb(result: LTApiResult): VerbResult {
    const outcome = verbOutcomeOf(result.status);
    if (!outcome) throw new Error(`escalation verb failed ${result.status}: ${result.error}`);
    return outcome === VERB_OUTCOME.DONE ? { outcome } : { outcome, detail: result.error, status: result.status };
  }

  async claim(as: Actor, id: string): Promise<VerbResult> {
    return this.verb(await escalationApi.claimEscalation({ id, durationMinutes: 60 }, this.auth(as)));
  }

  async accumulate(as: Actor, id: string, itemKey: string, payload: Record<string, any>, metadata?: Record<string, any>): Promise<VerbResult> {
    return this.held(as, id, () => escalationApi.accumulateItem({ id, itemKey, payload, ...(metadata ? { metadata } : {}) }, this.auth(as)));
  }

  async resolve(as: Actor, id: string, payload: Record<string, any>): Promise<VerbResult> {
    return this.held(as, id, () => escalationApi.resolveEscalation({ id, resolverPayload: payload }, this.auth(as)));
  }

  /** A verb on a row whose claim lapsed while the gateway held it, as a long watch: claim again, then repeat it once. */
  private async held(as: Actor, id: string, run: () => Promise<LTApiResult>): Promise<VerbResult> {
    const first = await run();
    if (!isClaimExpired(first.data)) return this.verb(first);
    const claimed = await this.claim(as, id);
    return this.verb(claimed.outcome === VERB_OUTCOME.DONE ? await run() : first);
  }

  async create(as: Actor, input: CreateRowInput): Promise<CreatedRow> {
    const result = await escalationApi.createEscalation({ ...input }, this.auth(as));
    if (result.status >= 300) throw new Error(`create failed ${result.status}: ${result.error}`);
    const row = result.data as { id: string; status?: string; created_at?: string | Date };
    const createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at;
    return { id: row.id, ...(row.status ? { status: row.status } : {}), ...(createdAt ? { created_at: createdAt } : {}) };
  }

  async itemKeys(id: string): Promise<string[]> {
    return (await this.items(id)).map((i) => i.itemKey);
  }

  async items(id: string): Promise<RowItem[]> {
    const result = await escalationApi.getEscalationItems({ id }, this.auth(CONTROLLER));
    if (result.status === NO_ITEMS_STATUS) return [];
    if (result.status >= 300) throw new Error(`items failed ${result.status}: ${result.error}`);
    return (result.data as any).items.map((i: any) => ({ itemKey: i.itemKey, payload: i.payload ?? {}, ...(i.actor ? { actor: i.actor } : {}) }));
  }

  async get(id: string): Promise<Record<string, any> | null> {
    if (!isUuid(id)) return null;
    const result = await escalationApi.getEscalation({ id }, this.auth(CONTROLLER));
    if (result.status === 403 || result.status === 404) return null;
    if (result.status >= 300) throw new Error(`get failed ${result.status}: ${result.error}`);
    return result.data as Record<string, any>;
  }

  async listOpen(query: OpenRowQuery): Promise<Record<string, any>[]> {
    return readAllPages(async (offset) => {
      const result = await escalationApi.listEscalations(
        { ...query, status: 'pending', limit: OPEN_PAGE, offset, sort_by: 'created_at', order: 'asc' }, this.auth(CONTROLLER),
      );
      if (result.status >= 300) throw new Error(`list failed ${result.status}: ${result.error}`);
      return (result.data as any).escalations;
    });
  }

  async listEnded(query: EndedRowQuery): Promise<Record<string, any>[]> {
    const result = await escalationApi.listEscalations(endedListQuery(query) as Parameters<typeof escalationApi.listEscalations>[0], this.auth(CONTROLLER));
    if (result.status >= 300) throw new Error(`list failed ${result.status}: ${result.error}`);
    return (result.data as any).escalations;
  }
}
