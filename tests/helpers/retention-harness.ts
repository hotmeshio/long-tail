import { vi } from 'vitest';
import type { Types } from '@hotmeshio/hotmesh';

import { retentionClock } from '../../services/retention/clock';
import { NOW, pressure } from './retention-fixtures';
import { answer, resetTables, tables } from './retention-db';

type Target = Types.RetentionTarget;

/** SDK stand-ins; test files route '@hotmeshio/hotmesh' here with vi.mock. */
export const dba = {
  deleteRetentionBatch: vi.fn(),
  readRetentionPressure: vi.fn(),
  readRetentionOverview: vi.fn(),
  surveyRetention: vi.fn(),
  discoverRetentionApps: vi.fn(),
};

export const virtual = {
  cron: vi.fn(async () => true),
  interrupt: vi.fn(async () => true),
  getContext: vi.fn(() => ({ workflowId: '' })),
};

/** A client that answers retention statements from the in-memory tables and records what it ran. */
export function fakeClient() {
  const queries: string[] = [];
  const listeners: Record<string, Array<(...args: any[]) => void>> = {};
  const client = {
    queries,
    ended: false,
    released: false,
    /** Fire a client event, as pg does when the backend goes away. */
    emit: (event: string, ...args: any[]) => (listeners[event] ?? []).forEach((fn) => fn(...args)),
    query: async (text: string, values?: unknown[]) => {
      queries.push(text);
      return answer(text, values);
    },
    end: async () => { client.ended = true; },
    release: () => { client.released = true; },
    on: (event: string, fn: (...args: any[]) => void) => {
      (listeners[event] ??= []).push(fn);
      return client;
    },
  };
  return client;
}

/** lib/db stand-ins; test files route '../../../lib/db' here with vi.mock. */
export const db = {
  clients: [] as Array<ReturnType<typeof fakeClient>>,
  connectDedicatedClient: vi.fn(async () => {
    const client = fakeClient();
    db.clients.push(client);
    return client;
  }),
  getPool: () => ({
    query: (text: string, values?: unknown[]) => answer(text, values),
    connect: async () => fakeClient(),
  }),
  getConnection: () => ({}),
};

let clockMs = NOW.getTime();

/** Deterministic time: sleeping advances the clock and yields once. */
export function installClock(): void {
  clockMs = NOW.getTime();
  tables.nowMs = () => clockMs;
  retentionClock.now = () => clockMs;
  retentionClock.sleep = async (ms: number) => {
    clockMs += ms;
    await new Promise((resolve) => setImmediate(resolve));
  };
}

export function advanceClock(ms: number): void {
  clockMs += ms;
}

export interface TableOptions {
  attributesPerJob?: number;
  msFor?: (limit: number, call: number) => number;
}

/** Rows remaining per target; batches delete from it oldest first. */
export function installTables(rows: Partial<Record<Target, number>>, options: TableOptions = {}) {
  const remaining: Partial<Record<Target, number>> = { ...rows };
  const calls: Array<{ target: Target; limit: number; after: Types.RetentionWatermark | null | undefined; minimumAgeDays?: number; references?: Types.RetentionEscalationReference[] }> = [];
  let call = 0;
  dba.deleteRetentionBatch.mockImplementation(async (opts: Types.DeleteRetentionBatchOptions) => {
    const target = opts.criteria.target;
    const left = remaining[target] ?? 0;
    const deleted = Math.min(left, opts.limit);
    remaining[target] = left - deleted;
    calls.push({ target, limit: opts.limit, after: opts.after, minimumAgeDays: opts.minimumAgeDays, references: opts.criteria.references });
    const ms = options.msFor ? options.msFor(opts.limit, call++) : 100;
    clockMs += ms;
    return {
      target,
      deleted,
      attributesDeleted: target === 'jobs' ? deleted * (options.attributesPerJob ?? 0) : 0,
      watermark: deleted ? { at: new Date(clockMs).toISOString(), id: String(calls.length) } : null,
      done: deleted < opts.limit,
      rehearsed: Boolean(opts.rehearse),
      ms,
    } satisfies Types.RetentionBatchResult;
  });
  return { remaining, limits: calls, calls };
}

export function resetHarness(): void {
  vi.clearAllMocks();
  resetTables();
  db.clients = [];
  dba.readRetentionPressure.mockResolvedValue(pressure());
  installClock();
}

/** Yield until the predicate holds. */
export async function settle(predicate: () => boolean, rounds = 5_000): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('condition did not settle');
}

export { tables };
