/**
 * Guided retention end to end through the HTTP API against docker compose.
 *
 * Seeds rows in the local durable schema dated 400 days back and scopes
 * every plan to 365 days, so only seeded rows are ever in scope; local
 * development rows are far younger. Covers a full session, the singleton,
 * cancel, a crashed runner resumed from its watermark, and a schedule made
 * from a session that runs now and skips while another session is active.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { Client } from 'pg';

import { ApiClient, log } from './helpers';

const PASSWORD = 'l0ngt@1l';
const TAG = `lt-retention-it-${randomUUID().slice(0, 8)}`;
const STREAM = TAG;
const ROLE = TAG;
const DAY = "interval '1 day'";
const BASE = '/api/maintenance/retention';
const SCOPE_365 = { amount: 365, unit: 'days' };
const ATTRIBUTES_PER_JOB = 5;

const api = new ApiClient();
const pg = new Client({
  host: process.env.POSTGRES_HOST || 'localhost',
  port: Number(process.env.LT_PG_PORT || 5415),
  user: 'postgres',
  password: 'password',
  database: process.env.LT_IT_DATABASE || 'longtail',
});

const sessionIds: string[] = [];
const scheduleIds: string[] = [];
const jobKey = (name: string) => `hmsh:durable:j:${TAG}-${name}`;

async function insertJob(name: string, expiredDays: number | null): Promise<void> {
  const expired = expiredDays === null ? 'NULL' : `now() - ${expiredDays} * ${DAY}`;
  const { rows } = await pg.query(
    `INSERT INTO durable.jobs (key, entity, status, created_at, updated_at, expired_at)
     VALUES ($1, 'retentionIt', $2, now() - 400 * ${DAY}, now() - 400 * ${DAY}, ${expired}) RETURNING id`,
    [jobKey(name), expiredDays === null ? 1 : 0],
  );
  for (let i = 0; i < ATTRIBUTES_PER_JOB; i++) {
    await pg.query(`INSERT INTO durable.jobs_attributes (job_id, symbol, dimension, value, type) VALUES ($1, $2, '', '{}', 'adata')`, [rows[0].id, `s${i}`]);
  }
}

async function insertMessages(count: number, deadLettered = false): Promise<void> {
  await pg.query(
    `INSERT INTO durable.worker_streams (stream_name, message, created_at, expired_at, dead_lettered_at)
     SELECT $1, '{}', now() - 400 * ${DAY}, now() - 400 * ${DAY}, ${deadLettered ? `now() - 400 * ${DAY}` : 'NULL'}
       FROM generate_series(1, $2)`,
    [STREAM, count],
  );
}

const count = async (sql: string, values: unknown[] = []) => Number((await pg.query(sql, values)).rows[0].n);
const seededJobs = () => count(`SELECT count(*) AS n FROM durable.jobs WHERE key LIKE $1`, [`hmsh:durable:j:${TAG}-%`]);
const seededMessages = () => count(`SELECT count(*) AS n FROM durable.worker_streams WHERE stream_name = $1`, [STREAM]);

async function plan(targets: unknown[]): Promise<any> {
  const { data } = await api.post(`${BASE}/plans`, { appId: 'durable', targets, rehearse: false });
  return data;
}

async function start(planned: any, pacing?: unknown): Promise<any> {
  const { status, data } = await api.post(`${BASE}/sessions`, { token: planned.plan.token, confirm: planned.plan.confirmPhrase, pacing });
  expect(status).toBe(202);
  sessionIds.push(data.session.id);
  return data.session;
}

async function waitFor(id: string, statuses: string[]): Promise<any> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const { data } = await api.get(`${BASE}/sessions/${id}`);
    if (statuses.includes(data.session.status)) return data.session;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`session ${id} never reached ${statuses.join('/')}`);
}

const SLOW = { maxRowsPerBatch: 1_000, restRatio: 10, targetBatchMs: 50 };
const workerOnly = [{ target: 'worker_streams', olderThan: SCOPE_365 }];

beforeAll(async () => {
  await pg.connect();
  await api.login('superadmin', PASSWORD);
  for (const name of ['done-1', 'done-2', 'done-3', 'escalated']) await insertJob(name, 370);
  await insertJob('open', null);
  await insertJob('in-retention', -10);
  await pg.query(
    `INSERT INTO public.hmsh_escalations (namespace, app_id, workflow_id, role, status, type, subtype)
     VALUES ('hmsh', 'durable', $1, $2, 'pending', 'retention-it', 'probe')`,
    [`${TAG}-escalated`, ROLE],
  );
  await insertMessages(4);
  await insertMessages(1, true);
  log('setup', `seeded ${TAG}`);
});

afterAll(async () => {
  for (const id of scheduleIds) await api.delete(`${BASE}/schedules/${id}`).catch(() => {});
  await pg.query(`DELETE FROM lt_retention_sessions WHERE id = ANY($1::uuid[]) OR schedule_id = ANY($2::uuid[])`, [sessionIds, scheduleIds]);
  await pg.query(`DELETE FROM durable.jobs WHERE key LIKE $1`, [`hmsh:durable:j:${TAG}-%`]);
  await pg.query(`DELETE FROM durable.worker_streams WHERE stream_name = $1`, [STREAM]);
  await pg.query(`DELETE FROM public.hmsh_escalations WHERE role = $1`, [ROLE]);
  expect(await count(`SELECT count(*) AS n FROM pg_locks WHERE locktype = 'advisory' AND classid = 19540 AND objid = 29541`)).toBe(0);
  await pg.end();
});

describe('guided retention sessions (integration)', () => {
  it('runs a plan to completion, deleting only the eligible rows and their attributes', async () => {
    const planned = await plan([{ target: 'jobs', olderThan: SCOPE_365 }, { target: 'worker_streams', olderThan: SCOPE_365 }]);
    expect(planned.plan.totalEligible).toBe(7);
    await expect(api.post(`${BASE}/sessions`, { token: planned.plan.token, confirm: 'DELETE 8 FROM durable' })).rejects.toThrow(/→ 422/);
    const session = await start(planned);
    const done = await waitFor(session.id, ['completed']);
    expect(done.totals).toMatchObject({ planned: 7, deleted: 7, attributesDeleted: 3 * ATTRIBUTES_PER_JOB });
    expect(done.scope).toEqual([{ target: 'worker_streams', olderThan: SCOPE_365, includeDeadLettered: false }, { target: 'jobs', olderThan: SCOPE_365 }]);
    const left = await pg.query(`SELECT key FROM durable.jobs WHERE key LIKE $1 ORDER BY key`, [`hmsh:durable:j:${TAG}-%`]);
    expect(left.rows.map((r) => r.key)).toEqual([jobKey('escalated'), jobKey('in-retention'), jobKey('open')]);
    expect(await seededMessages()).toBe(1);
    await expect(api.post(`${BASE}/sessions`, { token: planned.plan.token, confirm: planned.plan.confirmPhrase })).rejects.toThrow(/→ 409/);
  });

  it('holds one session at a time, and cancels after the current batch', async () => {
    await insertMessages(5_000);
    const session = await start(await plan(workerOnly), SLOW);
    await api.post(`${BASE}/sessions/${session.id}/pause`);
    await waitFor(session.id, ['paused']);
    const other = await plan(workerOnly);
    await expect(api.post(`${BASE}/sessions`, { token: other.plan.token, confirm: other.plan.confirmPhrase })).rejects.toThrow(/→ 409/);
    const { data: listed } = await api.get(`${BASE}/sessions`);
    expect(listed.active.id).toBe(session.id);
    await api.post(`${BASE}/sessions/${session.id}/cancel`);
    const cancelled = await waitFor(session.id, ['cancelled']);
    expect(cancelled.totals.deleted).toBeLessThan(cancelled.totals.planned);
  });

  it('marks a session whose runner died interrupted, then resumes it within its caps', async () => {
    const before = await seededMessages();
    const session = await start(await plan(workerOnly), SLOW);
    await api.post(`${BASE}/sessions/${session.id}/pause`);
    const paused = await waitFor(session.id, ['paused']);
    await pg.query(`SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND classid = 19540 AND objid = 29541 AND granted`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await pg.query(`UPDATE lt_retention_sessions SET heartbeat_at = now() - interval '2 minutes' WHERE id = $1`, [session.id]);
    const interrupted = await waitFor(session.id, ['interrupted']);
    expect(interrupted).toMatchObject({ resumable: true });
    const { data } = await api.post(`${BASE}/sessions/${session.id}/resume`);
    expect(data.session.status).toBe('running');
    const done = await waitFor(session.id, ['completed']);
    expect(done.totals.deleted).toBe(paused.totals.planned);
    expect(await seededMessages()).toBe(before - paused.totals.planned);
  });
});

describe('guided retention schedules (integration)', () => {
  let scheduleId = '';

  it('creates a schedule from a past session after the phrase', async () => {
    const { data: history } = await api.get(`${BASE}/sessions`, { status: 'completed', limit: '1' });
    const source = history.sessions[0];
    const { data: preview } = await api.post(`${BASE}/schedules/preview`, { sessionId: source.id, cron: '0 4 * * 0' });
    expect(preview).toMatchObject({ cadence: 'Weekly on Sunday at 04:00 UTC', confirmPhrase: 'SCHEDULE durable WEEKLY', problems: [] });
    await expect(api.post(`${BASE}/schedules`, { sessionId: source.id, cron: '0 4 * * 0', confirm: 'yes' })).rejects.toThrow(/→ 422/);
    const { status, data } = await api.post(`${BASE}/schedules`, { sessionId: source.id, cron: '0 4 * * 0', confirm: preview.confirmPhrase });
    expect(status).toBe(201);
    scheduleId = data.schedule.id;
    scheduleIds.push(scheduleId);
    expect(data.schedule).toMatchObject({ enabled: true, sourceSessionId: source.id, scope: source.scope });
  });

  it('runs now as a scheduled session that shows in history', async () => {
    await insertMessages(50);
    const { status, data } = await api.post(`${BASE}/schedules/${scheduleId}/run`);
    expect(status).toBe(202);
    expect(data.session).toMatchObject({ kind: 'scheduled', scheduleId });
    sessionIds.push(data.session.id);
    await waitFor(data.session.id, ['completed']);
    const { data: history } = await api.get(`${BASE}/sessions`, { kind: 'scheduled', scheduleId });
    expect(history.sessions.map((s: any) => s.id)).toContain(data.session.id);
    const { data: schedules } = await api.get(`${BASE}/schedules`);
    expect(schedules.schedules.find((s: any) => s.id === scheduleId)).toMatchObject({ lastSessionId: data.session.id, lastStatus: 'completed' });
  });

  it('records a skip when another session is active', async () => {
    await insertMessages(5_000);
    const manual = await start(await plan(workerOnly), SLOW);
    await api.post(`${BASE}/sessions/${manual.id}/pause`);
    await waitFor(manual.id, ['paused']);
    const { data } = await api.post(`${BASE}/schedules/${scheduleId}/run`);
    sessionIds.push(data.session.id);
    expect(data.session).toMatchObject({ status: 'skipped', pauseReason: 'another session was active' });
    await api.post(`${BASE}/sessions/${manual.id}/cancel`);
    await waitFor(manual.id, ['cancelled']);
  });
});
