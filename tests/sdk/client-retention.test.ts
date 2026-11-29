import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../api/retention', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/retention')>()),
  getRetentionOverview: vi.fn(),
  createRetentionPlan: vi.fn(),
  startRetentionSession: vi.fn(),
  commandRetentionSession: vi.fn(),
  updateRetentionSchedule: vi.fn(),
}));

import * as retentionApi from '../../api/retention';
import * as api from '../../api';
import { createClient } from '../../sdk';

const ENGINEER = { userId: 'eng-1' };
const PLAN = { appId: 'durable', targets: [{ target: 'jobs' as const, olderThan: { amount: 90, unit: 'days' as const } }] };
const OK = { status: 200, data: {} };

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of ['getRetentionOverview', 'createRetentionPlan', 'startRetentionSession', 'commandRetentionSession', 'updateRetentionSchedule'] as const) {
    vi.mocked(retentionApi[fn]).mockResolvedValue(OK as any);
  }
});

describe('createClient retention', () => {
  it('the api barrel exports retention', () => {
    expect(api.retention.createRetentionPlan).toBe(retentionApi.createRetentionPlan);
  });

  it('reads need no auth', async () => {
    await createClient().retention.getOverview('durable');
    expect(retentionApi.getRetentionOverview).toHaveBeenCalledWith('durable');
  });

  it('plans and sessions act as the client auth, or a per-call override', async () => {
    const lt = createClient({ auth: ENGINEER });
    await lt.retention.createPlan(PLAN);
    expect(retentionApi.createRetentionPlan).toHaveBeenCalledWith(PLAN, ENGINEER);
    await lt.retention.startSession({ token: 't', confirm: 'DELETE 1 FROM durable' }, { userId: 'eng-2' });
    expect(retentionApi.startRetentionSession).toHaveBeenCalledWith({ token: 't', confirm: 'DELETE 1 FROM durable' }, { userId: 'eng-2' });
  });

  it('session commands and schedule edits carry the id and the auth', async () => {
    const lt = createClient({ auth: ENGINEER });
    await lt.retention.commandSession('s-1', 'pause');
    expect(retentionApi.commandRetentionSession).toHaveBeenCalledWith('s-1', 'pause', ENGINEER);
    await lt.retention.updateSchedule('sch-1', { enabled: false });
    expect(retentionApi.updateRetentionSchedule).toHaveBeenCalledWith('sch-1', { enabled: false }, ENGINEER);
  });

  it('answers 401 without auth and never calls the api', async () => {
    const lt = createClient();
    expect(await lt.retention.createPlan(PLAN)).toEqual({ status: 401, error: 'Auth context required' });
    expect(await lt.retention.commandSession('s-1', 'cancel')).toEqual({ status: 401, error: 'Auth context required' });
    expect(retentionApi.createRetentionPlan).not.toHaveBeenCalled();
    expect(retentionApi.commandRetentionSession).not.toHaveBeenCalled();
  });
});
