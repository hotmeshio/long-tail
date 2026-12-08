import { describe, it, expect, afterAll, vi } from 'vitest';

import { setupRouteTest, authHeaders } from './setup';
import { getPool } from '../../lib/db';
import { FakeDurableProvider } from '../helpers/fake-durable-provider';

// Rows parked with a form embedded in metadata (the original location) and in
// the envelope, on a role that enforces its form: both are enforced against
// their own form, stored the same way, and delivered the same payload.
const ROLE = 'embedded-form-check';
const ROLE_FORM = { required: ['status'], properties: { status: { type: 'string' } } };
const ROW_FORM = { required: ['action'], properties: { action: { type: 'string', enum: ['send-home', 'pause'] } } };

const provider = new FakeDurableProvider('route-embedded-form');
const ctx = setupRouteTest(4673, {
  durable: { provider },
  roles: [{ role: ROLE, title: 'Embedded form check', form_schema: ROLE_FORM, enforce_schema: true }],
} as any);

const RUN = `route-embedded-form-${Date.now()}`;

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${ctx.BASE}${path}`, { method, headers: authHeaders(ctx.builderToken), body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
}

const PARKED = {
  metadata: (key: string) => ({ workflowId: `${RUN}-${key}`, waitKey: 'review', role: ROLE, type: 'review', metadata: { machineId: 'p-1', form_schema: ROW_FORM } }),
  envelope: (key: string) => ({ workflowId: `${RUN}-${key}`, waitKey: 'review', role: ROLE, type: 'review', metadata: { machineId: 'p-1' }, formSchema: ROW_FORM }),
};

describe.each(Object.keys(PARKED) as Array<keyof typeof PARKED>)('a row parked with its form in %s', (where) => {
  afterAll(async () => {
    const pool = getPool();
    await pool.query(`DELETE FROM public.hmsh_escalations WHERE id IN (SELECT escalation_id FROM lt_durable_waits WHERE workflow_id LIKE $1)`, [`${RUN}%`]);
    await pool.query('DELETE FROM lt_durable_waits WHERE workflow_id LIKE $1', [`${RUN}%`]);
  });

  it('refuses a payload its own form rejects, even one the role form would accept', async () => {
    const opened = await call('POST', '/escalations/waits', PARKED[where](`${where}-refuse`));
    expect(opened.status).toBe(201);
    await call('POST', `/escalations/${opened.data.escalationId}/claim`, {});
    const refused = await call('POST', `/escalations/${opened.data.escalationId}/resolve`, { resolverPayload: { status: 'done' } });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.data)).toContain('action');
  });

  it('resolves with a payload its own form accepts and delivers it to the workflow', async () => {
    const opened = await call('POST', '/escalations/waits', PARKED[where](`${where}-accept`));
    const id = opened.data.escalationId;
    await call('POST', `/escalations/${id}/claim`, {});
    const resolved = await call('POST', `/escalations/${id}/resolve`, { resolverPayload: { action: 'send-home' } });
    expect(resolved.status).toBe(200);
    const delivered = await vi.waitFor(() => {
      const found = provider.deliveries.find((d) => d.ref.workflowId === `${RUN}-${where}-accept`);
      if (!found) throw new Error('not delivered yet');
      return found;
    }, { timeout: 10_000, interval: 100 });
    expect(JSON.stringify(delivered.outcome)).toContain('send-home');
  });

  it('keeps metadata to facets when the form rides the envelope', async () => {
    const opened = await call('POST', '/escalations/waits', PARKED[where](`${where}-stored`));
    const { rows } = await getPool().query('SELECT metadata, envelope FROM public.hmsh_escalations WHERE id = $1', [opened.data.escalationId]);
    if (where === 'envelope') {
      expect(rows[0].metadata).toEqual({ machineId: 'p-1' });
      expect(rows[0].envelope).toEqual({ form_schema: ROW_FORM });
    } else {
      expect(rows[0].metadata).toEqual({ machineId: 'p-1', form_schema: ROW_FORM });
    }
  });
});
