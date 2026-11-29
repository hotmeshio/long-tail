/**
 * Guided retention of ended escalations, end to end through the HTTP API
 * against docker compose.
 *
 * Seeds escalations for app 'durable' dated 400 days back and scopes the plan
 * to 365 days, so only seeded rows can be in scope. Of three seeded rows only
 * the ended one with nothing waiting on it is deleted: the pending row stays,
 * and so does the ended row whose relay outcome is still undelivered.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { Client } from 'pg';

import { ApiClient, log } from './helpers';

const PASSWORD = 'l0ngt@1l';
const TAG = `lt-retention-esc-${randomUUID().slice(0, 8)}`;
const ROLE = TAG;
const PROVIDER = TAG;
const DAY = "interval '1 day'";
const BASE = '/api/maintenance/retention';
const SCOPE_365 = { amount: 365, unit: 'days' };

const api = new ApiClient();
const pg = new Client({
  host: process.env.POSTGRES_HOST || 'localhost',
  port: Number(process.env.LT_PG_PORT || 5415),
  user: 'postgres',
  password: 'password',
  database: process.env.LT_IT_DATABASE || 'longtail',
});

const sessionIds: string[] = [];
const ids: Record<'ended' | 'pending' | 'awaiting', string> = { ended: '', pending: '', awaiting: '' };

async function insertEscalation(name: string, status: 'resolved' | 'pending'): Promise<string> {
  const ended = status === 'resolved' ? `now() - 400 * ${DAY}` : 'NULL';
  const { rows } = await pg.query(
    `INSERT INTO public.hmsh_escalations
       (namespace, app_id, workflow_id, role, status, type, subtype, created_at, updated_at, resolved_at)
     VALUES ('hmsh', 'durable', $1, $2, $3, 'retention-it', 'probe', now() - 401 * ${DAY}, now() - 400 * ${DAY}, ${ended})
     RETURNING id`,
    [`${TAG}-${name}`, ROLE, status],
  );
  return rows[0].id;
}

const remaining = async () => (await pg.query(
  `SELECT id FROM public.hmsh_escalations WHERE role = $1`, [ROLE],
)).rows.map((r) => r.id).sort();

beforeAll(async () => {
  await pg.connect();
  await api.login('superadmin', PASSWORD);
  ids.ended = await insertEscalation('ended', 'resolved');
  ids.pending = await insertEscalation('pending', 'pending');
  ids.awaiting = await insertEscalation('awaiting', 'resolved');
  // An outcome the relay has yet to deliver; its next attempt is a day out so the running relay leaves it alone.
  await pg.query(
    `INSERT INTO lt_durable_waits (escalation_id, provider, workflow_id, wait_key, next_attempt_at)
     VALUES ($1, $2, $3, 'probe', now() + ${DAY})`,
    [ids.awaiting, PROVIDER, `${TAG}-awaiting`],
  );
  log('setup', `seeded ${TAG}`);
});

afterAll(async () => {
  await pg.query(`DELETE FROM lt_retention_sessions WHERE id = ANY($1::uuid[])`, [sessionIds]);
  await pg.query(`DELETE FROM lt_durable_waits WHERE provider = $1`, [PROVIDER]);
  await pg.query(`DELETE FROM public.hmsh_escalations WHERE role = $1`, [ROLE]);
  await pg.end();
});

describe('guided retention of escalations (integration)', () => {
  it('lists escalations as a target with a 90-day default minimum', async () => {
    const { data } = await api.get(`${BASE}/policy`);
    expect(data.targets.map((t: any) => t.target)).toEqual(['engine_streams', 'worker_streams', 'jobs', 'escalations']);
    expect(data.targets.find((t: any) => t.target === 'escalations').floorDays).toBe(90);
  });

  it('refuses a scope inside the escalations minimum', async () => {
    await expect(api.post(`${BASE}/plans`, {
      appId: 'durable', rehearse: false, targets: [{ target: 'escalations', olderThan: { amount: 60, unit: 'days' } }],
    })).rejects.toThrow(/→ 422/);
  });

  it('deletes only the ended escalation with nothing waiting on it', async () => {
    const { data: planned } = await api.post(`${BASE}/plans`, {
      appId: 'durable', rehearse: false, targets: [{ target: 'escalations', olderThan: SCOPE_365 }],
    });
    const survey = planned.survey.targets.find((t: any) => t.target === 'escalations');
    expect(planned.plan.totalEligible).toBe(1);
    expect(survey.protected.openReference).toBe(1);
    expect(survey.protected.pending).toBeGreaterThanOrEqual(1);

    const { status, data } = await api.post(`${BASE}/sessions`, { token: planned.plan.token, confirm: planned.plan.confirmPhrase });
    expect(status).toBe(202);
    sessionIds.push(data.session.id);

    const deadline = Date.now() + 60_000;
    let session = data.session;
    while (!['completed', 'failed'].includes(session.status) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      session = (await api.get(`${BASE}/sessions/${session.id}`)).data.session;
    }
    expect(session).toMatchObject({ status: 'completed', totals: { planned: 1, deleted: 1 } });
    expect(await remaining()).toEqual([ids.awaiting, ids.pending].sort());
  });
});
