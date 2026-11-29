import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@hotmeshio/hotmesh', async () => {
  const h = await import('../../helpers/retention-harness');
  return { DBA: h.dba, Virtual: h.virtual };
});
vi.mock('../../../lib/db', async () => (await import('../../helpers/retention-harness')).db);

import { connectRetention, disconnectRetention } from '../../../services/retention/lifecycle';
import { resetScheduleJobs } from '../../../services/retention/schedule-jobs';
import { resetHarness, tables, virtual } from '../../helpers/retention-harness';

beforeEach(() => {
  resetHarness();
  resetScheduleJobs();
});

const schedule = (id: string, overrides: Record<string, unknown>) =>
  tables.schedules.set(id, { id, cron: '0 8 * * *', enabled: true, cron_job_id: null, created_at: new Date(), ...overrides });

describe('retention lifecycle', () => {
  it('arms nothing when no schedule exists', async () => {
    await connectRetention();
    expect(virtual.cron).not.toHaveBeenCalled();
  });

  it('re-arms recorded jobs and gives an unrecorded schedule a fresh job', async () => {
    schedule('s1', { cron_job_id: 'lt-retention-kept' });
    schedule('s2', {});
    schedule('s3', { enabled: false, cron_job_id: 'lt-retention-off' });
    await connectRetention();
    const armed = virtual.cron.mock.calls.map((c: any[]) => c[0].options.id);
    expect(armed[0]).toBe('lt-retention-kept');
    expect(armed[1]).toMatch(/^lt-retention-/);
    expect(armed).not.toContain('lt-retention-off');
    expect(tables.schedules.get('s2').cron_job_id).toBe(armed[1]);
    expect(virtual.interrupt).not.toHaveBeenCalled();
  });

  it('settles orphaned sessions at startup', async () => {
    tables.sessions.set('x', { id: 'x', status: 'running', heartbeat_at: new Date(0), started_at: new Date(0), progress: { targets: [], rate: {}, guardrails: [] } });
    await connectRetention();
    expect(tables.sessions.get('x').status).toBe('interrupted');
  });

  it('shuts down quietly with no local session', async () => {
    await expect(disconnectRetention()).resolves.toBeUndefined();
    expect(virtual.interrupt).not.toHaveBeenCalled();
  });
});
