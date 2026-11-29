import { randomUUID } from 'crypto';

import * as sql from '../../services/retention/sql';
import { PLAN_ID_CONSTRAINT, SINGLETON_INDEX, UNIQUE_VIOLATION } from '../../services/retention/constants';

const ACTIVE = ['running', 'paused', 'cancelling'];

/** In-memory lt_retention_sessions and lt_retention_schedules answering the statements in services/retention/sql.ts. */
export const tables = {
  sessions: new Map<string, any>(),
  schedules: new Map<string, any>(),
  lockAvailable: true,
  lockHeld: false,
  nowMs: () => Date.now(),
};

export function resetTables(): void {
  tables.sessions.clear();
  tables.schedules.clear();
  tables.lockAvailable = true;
  tables.lockHeld = false;
}

const now = () => new Date(tables.nowMs());
const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);
const active = () => [...tables.sessions.values()].find((r) => ACTIVE.includes(r.status));

function unique(constraint: string): never {
  throw Object.assign(new Error(`duplicate key value violates unique constraint "${constraint}"`), { code: UNIQUE_VIOLATION, constraint });
}

function withLast(row: any) {
  const last = row.last_session_id ? tables.sessions.get(row.last_session_id) : null;
  return { ...row, last_status: last?.status ?? null, last_run_at: last?.started_at ?? null };
}

function insertSession(v: any[]) {
  const status = v[6];
  if (ACTIVE.includes(status) && active()) unique(SINGLETON_INDEX);
  if ([...tables.sessions.values()].some((r) => r.plan_id === v[3])) unique(PLAN_ID_CONSTRAINT);
  const row = {
    id: v[0], kind: v[1], schedule_id: v[2], plan_id: v[3], app_id: v[4], as_of: new Date(v[5]), status,
    pause_reason: v[7], requested_command: null, plan: parse(v[8]), scope: parse(v[9]), summary: parse(v[10]),
    pacing: parse(v[11]), progress: parse(v[12]), planned: v[13], deleted: 0, attributes_deleted: 0, batches: 0,
    instance: v[14], started_by: v[15], error: v[16], started_at: now(), heartbeat_at: now(),
    finished_at: ACTIVE.includes(status) ? null : now(), updated_at: now(),
  };
  tables.sessions.set(row.id, row);
  return [row];
}

function saveSession(v: any[]) {
  const row = tables.sessions.get(v[0]);
  if (!row || !ACTIVE.includes(row.status)) return [];
  Object.assign(row, { status: v[1], pause_reason: v[2], progress: parse(v[3]), deleted: v[4], attributes_deleted: v[5], batches: v[6], heartbeat_at: now(), updated_at: now() });
  if (v[7] !== null && row.requested_command === v[7]) row.requested_command = null;
  return [{ requested_command: row.requested_command }];
}

function finishSession(v: any[]) {
  const row = tables.sessions.get(v[0]);
  if (!row || !ACTIVE.includes(row.status)) return [];
  Object.assign(row, { status: v[1], error: v[2], progress: parse(v[3]), deleted: v[4], attributes_deleted: v[5], batches: v[6], pause_reason: null, requested_command: null, finished_at: now(), updated_at: now() });
  return [row];
}

function requestCommand(v: any[]) {
  const row = tables.sessions.get(v[0]);
  const [, command] = v;
  const allowed = row && ((command === 'pause' && ['running', 'paused'].includes(row.status))
    || (command === 'resume' && row.status === 'paused')
    || (command === 'cancel' && ACTIVE.includes(row.status)));
  if (!allowed) return [];
  row.requested_command = command;
  return [row];
}

function takeOver(v: any[]) {
  const row = tables.sessions.get(v[0]);
  if (!row || row.status !== 'interrupted') return [];
  if (active()) unique(SINGLETON_INDEX);
  Object.assign(row, { status: 'running', requested_command: null, pause_reason: null, error: null, finished_at: null, instance: v[1], heartbeat_at: now() });
  return [row];
}

function interruptStale(v: any[]) {
  if (tables.lockHeld) return [];
  const cutoff = tables.nowMs() - Number(v[0]);
  return [...tables.sessions.values()]
    .filter((r) => ACTIVE.includes(r.status) && r.heartbeat_at.getTime() < cutoff)
    .map((r) => Object.assign(r, { status: 'interrupted', requested_command: null, finished_at: now() }));
}

function matchingSessions([status, kind, scheduleId]: any[]) {
  return [...tables.sessions.values()]
    .filter((r) => (!status || r.status === status) && (!kind || r.kind === kind) && (!scheduleId || r.schedule_id === scheduleId))
    .sort((a, b) => b.started_at.getTime() - a.started_at.getTime() || (a.id < b.id ? 1 : -1));
}

function listSessions(v: any[]) {
  const [, , , limit, offset] = v;
  return matchingSessions(v).slice(offset, offset + limit);
}

function countSessions(v: any[]) {
  return [{ total: matchingSessions(v).length }];
}

function insertSchedule(v: any[]) {
  const row = {
    id: randomUUID(), name: v[0], app_id: v[1], scope: parse(v[2]), cron: v[3], max_rows_per_run: v[4], pacing: parse(v[5]),
    enabled: true, cron_job_id: v[6], source_session_id: v[7], last_session_id: null, consecutive_failures: 0,
    created_by: v[8], created_at: now(), updated_at: now(),
  };
  tables.schedules.set(row.id, row);
  return [row];
}

function updateSchedule(v: any[]) {
  const row = tables.schedules.get(v[0]);
  if (!row) return [];
  const replaced = row.cron_job_id;
  const reenabled = v[6] && !row.enabled;
  Object.assign(row, { name: v[1], scope: parse(v[2]), cron: v[3], max_rows_per_run: v[4], pacing: parse(v[5]), enabled: v[6], cron_job_id: v[7], updated_at: now() });
  if (reenabled) row.consecutive_failures = 0;
  return [{ ...row, replaced_job_id: replaced }];
}

function recordOutcome(v: any[]) {
  const row = tables.schedules.get(v[0]);
  if (!row) return [];
  const wasEnabled = row.enabled;
  const replaced = row.cron_job_id;
  row.last_session_id = v[1];
  if (v[2] === 'completed') row.consecutive_failures = 0;
  if (v[2] === 'failed') {
    row.consecutive_failures++;
    if (row.consecutive_failures >= v[3]) Object.assign(row, { enabled: false, cron_job_id: null });
  }
  return [{ ...row, was_enabled: wasEnabled, replaced_job_id: replaced }];
}

const handlers = new Map<string, (v: any[]) => any[]>([
  [sql.INSERT_SESSION, insertSession],
  [sql.SAVE_SESSION, saveSession],
  [sql.READ_COMMAND, (v) => { const r = tables.sessions.get(v[0]); return r && ACTIVE.includes(r.status) ? [{ requested_command: r.requested_command }] : []; }],
  [sql.FINISH_SESSION, finishSession],
  [sql.REQUEST_COMMAND, requestCommand],
  [sql.TAKE_OVER_SESSION, takeOver],
  [sql.INTERRUPT_STALE_SESSIONS, interruptStale],
  [sql.GET_SESSION, (v) => (tables.sessions.has(v[0]) ? [tables.sessions.get(v[0])] : [])],
  [sql.GET_ACTIVE_SESSION, () => (active() ? [active()] : [])],
  [sql.LIST_SESSIONS, listSessions],
  [sql.COUNT_SESSIONS, countSessions],
  [sql.INSERT_SCHEDULE, insertSchedule],
  [sql.UPDATE_SCHEDULE, updateSchedule],
  [sql.DELETE_SCHEDULE, (v) => { const r = tables.schedules.get(v[0]); tables.schedules.delete(v[0]); return r ? [r] : []; }],
  [sql.GET_SCHEDULE, (v) => (tables.schedules.has(v[0]) ? [tables.schedules.get(v[0])] : [])],
  [`${sql.GET_SCHEDULE} FOR UPDATE`, (v) => (tables.schedules.has(v[0]) ? [tables.schedules.get(v[0])] : [])],
  [sql.GET_SCHEDULE_BY_JOB, (v) => [...tables.schedules.values()].filter((r) => r.cron_job_id === v[0] && r.enabled)],
  [sql.LIST_SCHEDULES, () => [...tables.schedules.values()].map(withLast)],
  [sql.GET_SCHEDULE_WITH_LAST, (v) => (tables.schedules.has(v[0]) ? [withLast(tables.schedules.get(v[0]))] : [])],
  [sql.LIST_ENABLED_SCHEDULES, () => [...tables.schedules.values()].filter((r) => r.enabled)],
  [sql.RECORD_SCHEDULE_JOB, (v) => { const r = tables.schedules.get(v[0]); if (!r || !r.enabled || (r.cron_job_id ?? null) !== v[2]) return []; r.cron_job_id = v[1]; return [r]; }],
  [sql.RECORD_SCHEDULE_OUTCOME, recordOutcome],
  [sql.SCHEDULE_COUNTS, () => [{ total: tables.schedules.size, enabled: [...tables.schedules.values()].filter((r) => r.enabled).length }]],
  [sql.TRY_SESSION_LOCK, () => [{ locked: tables.lockAvailable }]],
  [sql.BACKEND_PID, () => [{ pid: 4242 }]],
]);

/** Answer one statement; unknown statements (BEGIN, locks, unlock) return no rows. */
export async function answer(text: string, values: unknown[] = []): Promise<{ rows: any[]; rowCount: number }> {
  if (text === 'SELECT now() AS now') return { rows: [{ now: now() }], rowCount: 1 };
  const handler = handlers.get(text);
  const rows = handler ? handler(values as any[]) : [];
  return { rows, rowCount: rows.length };
}
