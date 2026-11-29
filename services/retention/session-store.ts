import { hostname } from 'os';

import { getPool } from '../../lib/db';
import type {
  RetentionSession,
  RetentionSessionCommand,
  RetentionSessionKind,
  RetentionSessionStatus,
  RetentionSessionsQuery,
} from '../../types/retention';

import {
  PLAN_ID_CONSTRAINT, RETENTION_LOCK, SESSION_PAGE, SESSION_STATUS, SINGLETON_INDEX,
  STALE_SESSION_MS, UNIQUE_VIOLATION,
} from './constants';
import { RetentionError } from './errors';
import type { PlanPayload } from './plan-token';
import {
  FINISH_SESSION, GET_ACTIVE_SESSION, GET_SESSION, INSERT_SESSION, INTERRUPT_STALE_SESSIONS,
  COUNT_SESSIONS, LIST_SESSIONS, READ_COMMAND, REQUEST_COMMAND, SAVE_SESSION, TAKE_OVER_SESSION,
} from './sql';
import type { RetentionClient, StoredProgress } from './types';

/** This app instance, as recorded on the sessions it runs. */
export const INSTANCE = `${hostname()}:${process.pid}`;

const iso = (value: Date | string | null): string | null =>
  value == null ? null : new Date(value).toISOString();

export interface SessionTotals {
  deleted: number;
  attributesDeleted: number;
  batches: number;
}

export function rowToSession(row: any): RetentionSession {
  const progress: StoredProgress = row.progress ?? { targets: [], rate: { rowsPerSecond: 0, lastBatchMs: 0, batchSize: 0 }, guardrails: [] };
  const planned = Number(row.planned);
  const deleted = Number(row.deleted);
  return {
    id: row.id,
    kind: row.kind,
    scheduleId: row.schedule_id ?? null,
    planId: row.plan_id,
    appId: row.app_id,
    asOf: iso(row.as_of)!,
    status: row.status,
    pauseReason: row.pause_reason ?? null,
    requestedCommand: row.requested_command ?? null,
    startedBy: row.started_by,
    startedAt: iso(row.started_at)!,
    updatedAt: iso(row.updated_at)!,
    heartbeatAt: iso(row.heartbeat_at),
    finishedAt: iso(row.finished_at),
    pacing: row.pacing,
    scope: row.scope ?? [],
    summary: row.summary ?? [],
    targets: progress.targets.map(({ watermark: _w, ...t }) => t),
    totals: { planned, deleted, attributesDeleted: Number(row.attributes_deleted), batches: Number(row.batches) },
    rate: progress.rate,
    guardrails: progress.guardrails,
    error: row.error ?? null,
    instance: row.instance ?? null,
    resumable: row.status === SESSION_STATUS.INTERRUPTED && deleted < planned,
  };
}

function refuseDuplicate(err: any): never {
  if (err?.code === UNIQUE_VIOLATION && err?.constraint === SINGLETON_INDEX) {
    throw new RetentionError(409, 'another retention session is active; wait for it or cancel it');
  }
  if (err?.code === UNIQUE_VIOLATION && err?.constraint === PLAN_ID_CONSTRAINT) {
    throw new RetentionError(409, 'this plan already ran; review again for a fresh plan');
  }
  throw err;
}

export interface NewSession {
  id: string;
  kind: RetentionSessionKind;
  scheduleId: string | null;
  plan: PlanPayload;
  status: RetentionSessionStatus;
  pauseReason: string | null;
  pacing: unknown;
  progress: StoredProgress;
  startedBy: string;
  error?: string | null;
}

/** Insert a session. 409 when another session is active, or the plan already ran. */
export async function insertSession(session: NewSession, client: RetentionClient = getPool()): Promise<RetentionSession> {
  const { plan } = session;
  try {
    const { rows } = await client.query(INSERT_SESSION, [
      session.id, session.kind, session.scheduleId, plan.id, plan.appId, plan.asOf,
      session.status, session.pauseReason, JSON.stringify(plan), JSON.stringify(plan.scope),
      JSON.stringify(plan.summary), JSON.stringify(session.pacing), JSON.stringify(session.progress),
      plan.totalEligible, INSTANCE, session.startedBy, session.error ?? null,
    ]);
    return rowToSession(rows[0]);
  } catch (err) {
    refuseDuplicate(err);
  }
}

/** Save progress and heartbeat. Returns the command now waiting, or null when the row left the active set. */
export async function saveSession(
  client: RetentionClient,
  id: string,
  state: { status: RetentionSessionStatus; pauseReason: string | null; progress: StoredProgress; totals: SessionTotals; applied: RetentionSessionCommand | null },
): Promise<{ active: boolean; command: RetentionSessionCommand | null }> {
  const { rows } = await client.query(SAVE_SESSION, [
    id, state.status, state.pauseReason, JSON.stringify(state.progress),
    state.totals.deleted, state.totals.attributesDeleted, state.totals.batches, state.applied,
  ]);
  return rows.length ? { active: true, command: rows[0].requested_command ?? null } : { active: false, command: null };
}

export async function readCommand(client: RetentionClient, id: string): Promise<RetentionSessionCommand | null> {
  const { rows } = await client.query(READ_COMMAND, [id]);
  return rows[0]?.requested_command ?? null;
}

export async function finishSession(
  client: RetentionClient,
  id: string,
  state: { status: RetentionSessionStatus; error: string | null; progress: StoredProgress; totals: SessionTotals },
): Promise<RetentionSession | null> {
  const { rows } = await client.query(FINISH_SESSION, [
    id, state.status, state.error, JSON.stringify(state.progress),
    state.totals.deleted, state.totals.attributesDeleted, state.totals.batches,
  ]);
  return rows[0] ? rowToSession(rows[0]) : null;
}

/** Record a command on an active session; null when the session cannot take it. */
export async function requestCommand(id: string, command: RetentionSessionCommand): Promise<RetentionSession | null> {
  const { rows } = await getPool().query(REQUEST_COMMAND, [id, command]);
  return rows[0] ? rowToSession(rows[0]) : null;
}

/** Claim an interrupted session for this instance. 409 when another session is active. */
export async function takeOverSession(client: RetentionClient, id: string): Promise<any | null> {
  try {
    const { rows } = await client.query(TAKE_OVER_SESSION, [id, INSTANCE]);
    return rows[0] ?? null;
  } catch (err) {
    refuseDuplicate(err);
  }
}

/** Mark sessions interrupted whose runner is gone: heartbeat stale and lock free. */
export async function interruptStaleSessions(client: RetentionClient = getPool()): Promise<RetentionSession[]> {
  const { rows } = await client.query(INTERRUPT_STALE_SESSIONS, [STALE_SESSION_MS, RETENTION_LOCK.classId, RETENTION_LOCK.objId]);
  return rows.map(rowToSession);
}

export async function getSessionRow(id: string): Promise<any | null> {
  const { rows } = await getPool().query(GET_SESSION, [id]);
  return rows[0] ?? null;
}

export async function getActiveSession(): Promise<RetentionSession | null> {
  const { rows } = await getPool().query(GET_ACTIVE_SESSION);
  return rows[0] ? rowToSession(rows[0]) : null;
}

/** One page of history, newest first, with the total the filters match. */
export async function listSessionRows(query: RetentionSessionsQuery): Promise<{ sessions: RetentionSession[]; total: number }> {
  const limit = Math.min(Math.max(1, Math.floor(query.limit ?? SESSION_PAGE.default)), SESSION_PAGE.max);
  const offset = query.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0) throw new RetentionError(400, 'offset is a whole number, 0 or more');
  const filters = [query.status ?? null, query.kind ?? null, query.scheduleId ?? null];
  const [page, count] = await Promise.all([
    getPool().query(LIST_SESSIONS, [...filters, limit, offset]),
    getPool().query(COUNT_SESSIONS, filters),
  ]);
  return { sessions: page.rows.map(rowToSession), total: count.rows[0]?.total ?? 0 };
}
