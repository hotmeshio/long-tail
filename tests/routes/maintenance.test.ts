import { describe, it, expect } from 'vitest';
import { setupRouteTest, authHeaders } from './setup';

const ctx = setupRouteTest(4611, {
  maintenance: {
    appId: 'durable',
    schedule: '0 3 * * *',
    rules: [{ target: 'streams', olderThan: '7 days', action: 'delete' }],
  },
});

describe('Maintenance routes', () => {
  describe('GET /api/config/maintenance', () => {
    it('returns 401 without auth', async () => {
      const res = await fetch(`${ctx.BASE}/config/maintenance`);
      expect(res.status).toBe(401);
    });

    it('returns maintenance config', async () => {
      const res = await fetch(`${ctx.BASE}/config/maintenance`, {
        headers: authHeaders(ctx.memberToken),
      });
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.active).toBe(true);
      expect(body.config.schedule).toBe('0 3 * * *');
      expect(Array.isArray(body.config.rules)).toBe(true);
    });
  });

  describe('PUT /api/config/maintenance', () => {
    it('is retired: 410 with a link to guided retention, config unchanged', async () => {
      const before = await (await fetch(`${ctx.BASE}/config/maintenance`, { headers: authHeaders(ctx.adminToken) })).json();
      const res = await fetch(`${ctx.BASE}/config/maintenance`, {
        method: 'PUT',
        headers: authHeaders(ctx.adminToken),
        body: JSON.stringify({ schedule: '30 2 * * *', rules: [] }),
      });
      expect(res.status).toBe(410);
      expect(res.headers.get('link')).toBe('</api/maintenance/retention>; rel="successor-version"');
      expect((await res.json() as any).successor).toBe('/api/maintenance/retention');
      const after = await (await fetch(`${ctx.BASE}/config/maintenance`, { headers: authHeaders(ctx.adminToken) })).json();
      expect(after).toEqual(before);
    });
  });
});
