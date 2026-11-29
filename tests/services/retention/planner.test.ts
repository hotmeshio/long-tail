import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@hotmeshio/hotmesh', async () => ({ DBA: (await import('../../helpers/retention-harness')).dba }));
vi.mock('../../../lib/db', async () => (await import('../../helpers/retention-harness')).db);

import { config } from '../../../modules/config';
import { clearAppsCache } from '../../../services/retention/apps';
import { createPlan, scopeOf } from '../../../services/retention/planner';
import { verifyPlan } from '../../../services/retention/plan-token';
import { NOW, survey, targetSurvey } from '../../helpers/retention-fixtures';
import { db, dba, resetHarness } from '../../helpers/retention-harness';

const actor = { userId: '00000000-0000-4000-8000-0000000000e1' };
let saved: string;

beforeEach(() => {
  saved = config.JWT_SECRET;
  (config as any).JWT_SECRET = 'retention-planner-secret';
  resetHarness();
  clearAppsCache();
  dba.discoverRetentionApps.mockResolvedValue([{ schema: 'durable', tables: ['jobs', 'engine_streams', 'worker_streams'] }]);
  dba.surveyRetention.mockImplementation(async ({ criteria }: any) => survey(criteria.map((c: any) => targetSurvey({
    target: c.target, before: c.before, asOf: c.asOf, eligible: c.target === 'jobs' ? 40 : 0,
    attributes: c.target === 'jobs' ? { rows: 9_480, exact: true, perJob: 237, sampled: 40 } : undefined,
  }))));
  dba.deleteRetentionBatch.mockResolvedValue({ target: 'jobs', deleted: 20, attributesDeleted: 4_740, watermark: null, done: false, rehearsed: true, ms: 50 });
});
afterEach(() => { (config as any).JWT_SECRET = saved; });

describe('createPlan', () => {
  it('freezes the scope at the database clock and signs eligible counts as caps', async () => {
    const res = await createPlan({ appId: 'durable', targets: [{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }] }, actor);
    expect(res.plan.asOf).toBe(NOW.toISOString());
    expect(res.plan.targets).toEqual([{ target: 'jobs', before: '2026-08-30T12:00:00.000Z', includeDeadLettered: false, eligible: 40 }]);
    expect(res.plan.confirmPhrase).toBe('DELETE 40 FROM durable');
    expect(res.plan.createdBy).toBe(actor.userId);
    expect(verifyPlan(res.plan.token, NOW).totalEligible).toBe(40);
    expect(db.clients[0].ended).toBe(true);
  });

  it('rehearses only targets with rows in scope, rolled back', async () => {
    const res = await createPlan({
      appId: 'durable',
      targets: [{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }, { target: 'engine_streams', olderThan: { amount: 40, unit: 'days' } }],
    }, actor);
    expect(dba.deleteRetentionBatch).toHaveBeenCalledTimes(1);
    expect(dba.deleteRetentionBatch.mock.calls[0][0]).toMatchObject({ rehearse: true, limit: 20, criteria: { target: 'jobs', asOf: NOW.toISOString() } });
    expect(res.rehearsal).toEqual([{ target: 'jobs', deleted: 20, attributesDeleted: 4_740, ms: 50, rowsPerSecond: 95_200 }]);
    expect(res.advice.estimatedSeconds).not.toBeNull();
  });

  it('surveys and rehearses escalations with the relay guard, and no other target', async () => {
    dba.discoverRetentionApps.mockResolvedValue([{ schema: 'durable', tables: ['jobs', 'engine_streams', 'worker_streams', 'escalations'] }]);
    dba.surveyRetention.mockImplementation(async ({ criteria }: any) => survey(criteria.map((c: any) => targetSurvey({
      target: c.target, before: c.before, asOf: c.asOf, eligible: c.target === 'escalations' ? 12 : 0,
    }))));
    dba.deleteRetentionBatch.mockResolvedValue({ target: 'escalations', deleted: 12, attributesDeleted: 0, watermark: null, done: true, rehearsed: true, ms: 10 });
    const res = await createPlan({
      appId: 'durable',
      targets: [{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }, { target: 'escalations', olderThan: { amount: 120, unit: 'days' } }],
    }, actor);
    const criteria = dba.surveyRetention.mock.calls[0][0].criteria;
    const guard = [{ table: 'public.lt_durable_waits', column: 'escalation_id', openColumn: 'delivered_at' }];
    expect(criteria.find((c: any) => c.target === 'escalations').references).toEqual(guard);
    expect(criteria.find((c: any) => c.target === 'jobs').references).toBeUndefined();
    expect(dba.deleteRetentionBatch.mock.calls[0][0]).toMatchObject({ rehearse: true, limit: 500, criteria: { target: 'escalations', references: guard } });
    expect(res.plan.targets.map((t) => t.target)).toEqual(['jobs', 'escalations']);
  });

  it('skips the rehearsal when asked', async () => {
    const res = await createPlan({ appId: 'durable', rehearse: false, targets: [{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }] }, actor);
    expect(res.rehearsal).toBeNull();
    expect(dba.deleteRetentionBatch).not.toHaveBeenCalled();
  });

  it('refuses unknown app schemas, floor violations and missing signing, closing its session', async () => {
    await expect(createPlan({ appId: 'nope', targets: [{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }] }, actor)).rejects.toMatchObject({ status: 400 });
    await expect(createPlan({ appId: 'durable', targets: [{ target: 'jobs', olderThan: { amount: 3, unit: 'days' } }] }, actor)).rejects.toMatchObject({ status: 422 });
    expect(db.clients.every((c) => c.ended)).toBe(true);
    (config as any).JWT_SECRET = '';
    await expect(createPlan({ appId: 'durable', targets: [{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }] }, actor)).rejects.toMatchObject({ status: 503 });
    expect(dba.surveyRetention).not.toHaveBeenCalled();
  });

  it('carries the scope as relative ages and the survey summary in the signed plan', async () => {
    const before = new Date(NOW.getTime() - 45.2 * 86_400_000).toISOString();
    const response = await createPlan({
      appId: 'durable',
      targets: [{ target: 'jobs', olderThan: { amount: 90, unit: 'days' } }, { target: 'engine_streams', before }],
    }, actor);
    const payload = verifyPlan(response.plan.token, NOW);
    expect(payload.scope).toEqual([
      { target: 'engine_streams', olderThan: { amount: 46, unit: 'days' }, includeDeadLettered: false },
      { target: 'jobs', olderThan: { amount: 90, unit: 'days' } },
    ]);
    expect(payload.summary.find((t) => t.target === 'jobs')).toMatchObject({ eligible: 40, attributeRows: 9_480 });
    expect((response.plan as any).scope).toBeUndefined();
  });

  it('rounds an exact cutoff toward the older side', () => {
    const resolved = [{ target: 'jobs' as const, before: new Date(NOW.getTime() - 30.01 * 86_400_000).toISOString(), includeDeadLettered: false }];
    const scope = scopeOf({ appId: 'durable', targets: [{ target: 'jobs', before: resolved[0].before }] }, resolved, NOW);
    expect(scope[0].olderThan).toEqual({ amount: 31, unit: 'days' });
  });
});
