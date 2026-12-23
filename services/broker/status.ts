import { getPool } from '../../lib/db';
import { eventRegistry } from '../../lib/events';
import { sanitizeSubjectToken } from '../../lib/events/matching';
import { loggerRegistry } from '../../lib/logger';
import { BROKER_STATUS_GAP_MS } from '../../modules/defaults';
import type { BrokerState, BrokerStatus, BrokerWake } from '../../types/broker';

import { BROKER_EVENT_SOURCE, BROKER_LOG, brokerUpdatedSubject } from './constants';
import { DELETE_HOLDER_BROKERS, DELETE_UNDECLARED_BROKERS, LIST_BROKER_STATUS, UPSERT_BROKER_STATUS } from './sql';

/** What a broker's loop knows about itself right now. */
export interface BrokerSnapshot {
  state: BrokerState;
  roles: string[];
  governs?: { siteId: string; fleetId: string } | null;
  lastPassAt: Date | null;
  lastOkAt: Date | null;
  lastError: string | null;
  consecutiveFailures: number;
  counts: Record<string, number>;
  /** Why the last pass ran; null before the first. */
  wokenBy?: BrokerWake | null;
}

interface Slot {
  snapshot?: BrokerSnapshot;
  lastWrite: number;
  timer?: ReturnType<typeof setTimeout>;
  writing: boolean;
}

const LAST_ERROR_MAX_CHARS = 2_000;

/**
 * Writes each broker's row. A report marked `now` is written at once; every
 * other report rides a trailing throttle, one write per broker per gap, with
 * the latest snapshot winning. Each write publishes the broker's event.
 */
export class BrokerStatusWriter {
  private readonly slots = new Map<string, Slot>();
  private readonly inFlight = new Set<Promise<void>>();
  private closed = false;

  constructor(private readonly holder: string, private readonly gapMs: number = BROKER_STATUS_GAP_MS) {}

  report(name: string, snapshot: BrokerSnapshot, opts: { now?: boolean } = {}): void {
    if (this.closed) return;
    const slot = this.slot(name);
    slot.snapshot = snapshot;
    const wait = opts.now ? 0 : Math.max(0, slot.lastWrite + this.gapMs - performance.now());
    if (wait === 0) {
      clearTimeout(slot.timer);
      slot.timer = undefined;
      this.track(this.write(name, slot));
    } else if (!slot.timer) {
      slot.timer = setTimeout(() => {
        slot.timer = undefined;
        this.track(this.write(name, slot));
      }, wait);
    }
  }

  /** Stop writing; pending reports are dropped. Resolves once the writes already sent have finished. */
  async close(): Promise<void> {
    this.closed = true;
    for (const slot of this.slots.values()) clearTimeout(slot.timer);
    this.slots.clear();
    await Promise.allSettled([...this.inFlight]);
  }

  private track(write: Promise<void>): void {
    this.inFlight.add(write);
    void write.finally(() => this.inFlight.delete(write));
  }

  private slot(name: string): Slot {
    let slot = this.slots.get(name);
    if (!slot) {
      slot = { lastWrite: Number.NEGATIVE_INFINITY, writing: false };
      this.slots.set(name, slot);
    }
    return slot;
  }

  private async write(name: string, slot: Slot): Promise<void> {
    // A write in flight picks the newer snapshot up when it finishes.
    if (slot.writing || !slot.snapshot) return;
    const snapshot = slot.snapshot;
    slot.snapshot = undefined;
    slot.writing = true;
    slot.lastWrite = performance.now();
    try {
      await getPool().query(UPSERT_BROKER_STATUS, [
        name, this.holder, snapshot.state, snapshot.roles, snapshot.lastPassAt, snapshot.lastOkAt,
        snapshot.lastError?.slice(0, LAST_ERROR_MAX_CHARS) ?? null, snapshot.consecutiveFailures,
        JSON.stringify(snapshot.counts), snapshot.governs?.siteId ?? null, snapshot.governs?.fleetId ?? null,
        snapshot.wokenBy ?? null,
      ]);
      publishBrokerUpdated(name, { state: snapshot.state, holder: this.holder });
    } catch (err) {
      loggerRegistry.warn(BROKER_LOG.STATUS_WRITE_FAILED, { broker: name, error: (err as Error).message });
    } finally {
      slot.writing = false;
    }
    if (slot.snapshot && !this.closed) this.report(name, slot.snapshot);
  }
}

function publishBrokerUpdated(name: string, data: Record<string, unknown>): void {
  void eventRegistry
    .publish({
      type: brokerUpdatedSubject(sanitizeSubjectToken(name)),
      source: BROKER_EVENT_SOURCE,
      timestamp: new Date().toISOString(),
      data: { name, ...data },
    })
    .catch(() => {});
}

/** Drop rows for brokers this deployment no longer declares. */
export async function pruneBrokerStatus(declared: string[]): Promise<void> {
  await getPool().query(DELETE_UNDECLARED_BROKERS, [declared]);
}

/** A holder stopping cleanly removes its rows, so the list shows only brokers that run. */
export async function clearHolderStatus(holder: string, names: string[]): Promise<void> {
  const { rowCount } = await getPool().query(DELETE_HOLDER_BROKERS, [holder]);
  if (rowCount) for (const name of names) publishBrokerUpdated(name, { holder, stopped: true });
}

function iso(value: unknown): string | null {
  return value instanceof Date ? value.toISOString() : (value as string | null) ?? null;
}

export async function listBrokerStatus(): Promise<BrokerStatus[]> {
  const { rows } = await getPool().query(LIST_BROKER_STATUS);
  return rows.map((r) => ({
    name: r.name,
    holder: r.holder,
    state: r.state,
    roles: r.roles ?? [],
    governs: r.site_id && r.fleet_id ? { siteId: r.site_id, fleetId: r.fleet_id } : null,
    last_pass_at: iso(r.last_pass_at),
    last_ok_at: iso(r.last_ok_at),
    last_error: r.last_error ?? null,
    consecutive_failures: r.consecutive_failures,
    counts: r.counts ?? {},
    last_woken_by: r.last_woken_by ?? null,
    position: r.position ?? null,
    position_at: iso(r.position_at),
    updated_at: iso(r.updated_at) as string,
  }));
}
