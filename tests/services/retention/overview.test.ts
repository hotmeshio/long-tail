import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@hotmeshio/hotmesh', async () => {
  const h = await import('../../helpers/retention-harness');
  return { DBA: h.dba, Virtual: h.virtual };
});
vi.mock('../../../lib/db', async () => (await import('../../helpers/retention-harness')).db);

import { clearAppsCache } from '../../../services/retention/apps';
import { getOverview } from '../../../services/retention/overview';
import { dba, resetHarness, tables } from '../../helpers/retention-harness';

beforeEach(() => {
  resetHarness();
  clearAppsCache();
  dba.discoverRetentionApps.mockResolvedValue([{ schema: 'durable', tables: ['jobs'] }, { schema: 'graph', tables: ['jobs'] }]);
  dba.readRetentionOverview.mockImplementation(async ({ appId }: any) => ({ appId, schema: appId, readAt: 'now', targets: [], backlog: { engine: 0, worker: 0 } }));
});

const schedule = (id: string, cron: string, enabled: boolean) =>
  tables.schedules.set(id, { id, cron, enabled, created_at: new Date() });

describe('retention overview', () => {
  it('reads the default app with schedule counts and the soonest next run', async () => {
    schedule('s1', '0 8 * * *', true);
    schedule('s2', '30 7 * * *', true);
    schedule('s3', '0 1 * * *', false);
    const result = await getOverview();
    expect(result.overview.appId).toBe('durable');
    expect(result.active).toBeNull();
    expect(result.schedules).toMatchObject({ total: 3, enabled: 2 });
    expect(result.schedules.nextRunAt).toMatch(/T07:30:00.000Z$/);
  });

  it('reads a requested app and refuses an unknown one', async () => {
    expect((await getOverview('graph')).overview.appId).toBe('graph');
    await expect(getOverview('nowhere')).rejects.toMatchObject({ status: 400 });
  });

  it('reports no next run without enabled schedules', async () => {
    expect((await getOverview()).schedules).toEqual({ total: 0, enabled: 0, nextRunAt: null });
  });
});
