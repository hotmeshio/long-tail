import { describe, it, expect, vi, beforeEach } from 'vitest';

const service = vi.hoisted(() => ({
  getPolicy: vi.fn(),
  getOverview: vi.fn(),
  createPlan: vi.fn(),
  startSession: vi.fn(),
  listSessions: vi.fn(),
  getSession: vi.fn(),
  commandSession: vi.fn(),
  listSchedules: vi.fn(),
  previewSchedule: vi.fn(),
  createSchedule: vi.fn(),
  updateSchedule: vi.fn(),
  deleteSchedule: vi.fn(),
  runScheduleNow: vi.fn(),
}));

vi.mock('../../services/retention', async () => {
  const { RetentionError } = await import('../../services/retention/errors');
  const isSessionCommand = (v: unknown) => ['pause', 'resume', 'cancel'].includes(v as string);
  return { ...service, RetentionError, isSessionCommand };
});

import * as api from '../../api/retention';
import { RetentionError } from '../../services/retention/errors';

const auth = { userId: '00000000-0000-4000-8000-0000000000e1' };
const ID = '00000000-0000-4000-8000-0000000000f1';
const actor = { userId: auth.userId };

beforeEach(() => vi.clearAllMocks());

describe('retention api', () => {
  it('returns the policy and the overview for a requested app', async () => {
    service.getPolicy.mockResolvedValue({ planTtlSeconds: 900 });
    service.getOverview.mockResolvedValue({ active: null });
    expect(await api.getRetentionPolicy()).toEqual({ status: 200, data: { planTtlSeconds: 900 } });
    expect(await api.getRetentionOverview('graph')).toEqual({ status: 200, data: { active: null } });
    expect(service.getOverview).toHaveBeenCalledWith('graph');
  });

  it('passes the caller as the plan author', async () => {
    service.createPlan.mockResolvedValue({ plan: { id: 'p1' } });
    const body = { appId: 'durable', targets: [] };
    expect((await api.createRetentionPlan(body, auth)).status).toBe(200);
    expect(service.createPlan).toHaveBeenCalledWith(body, actor);
  });

  it('answers 202 with the session when a plan starts', async () => {
    service.startSession.mockResolvedValue({ id: ID, status: 'running' });
    expect(await api.startRetentionSession({ token: 't', confirm: 'c' }, auth)).toEqual({ status: 202, data: { session: { id: ID, status: 'running' } } });
  });

  it('maps refusals to their status and anything else to 500', async () => {
    for (const status of [400, 409, 410, 422, 503] as const) {
      service.startSession.mockRejectedValueOnce(new RetentionError(status, `refused ${status}`));
      expect(await api.startRetentionSession({ token: 't', confirm: 'c' }, auth)).toEqual({ status, error: `refused ${status}` });
    }
    service.listSessions.mockRejectedValueOnce(new Error('connection refused'));
    expect(await api.listRetentionSessions({})).toEqual({ status: 500, error: 'connection refused' });
  });

  it('turns history query strings into a typed query', async () => {
    service.listSessions.mockResolvedValue({ sessions: [], total: 0, active: null });
    await api.listRetentionSessions({ status: 'completed', kind: '', limit: '10', offset: '20' });
    expect(service.listSessions).toHaveBeenCalledWith({ status: 'completed', kind: undefined, scheduleId: undefined, limit: 10, offset: 20 });
  });

  it('guards ids and commands before reaching the service', async () => {
    expect((await api.getRetentionSession('not-a-uuid')).status).toBe(404);
    expect((await api.commandRetentionSession(ID, 'delete' as any, auth)).status).toBe(400);
    expect((await api.commandRetentionSession('x', 'pause', auth)).status).toBe(404);
    expect((await api.updateRetentionSchedule('x', {}, auth)).status).toBe(404);
    expect((await api.deleteRetentionSchedule('x', auth)).status).toBe(404);
    expect((await api.runRetentionSchedule('x', auth)).status).toBe(404);
    expect((await api.createRetentionSchedule({ sessionId: 'x', cron: '0 8 * * *', confirm: '' }, auth)).status).toBe(404);
    expect(service.getSession).not.toHaveBeenCalled();
    expect(service.commandSession).not.toHaveBeenCalled();
    expect(service.createSchedule).not.toHaveBeenCalled();
  });

  it('forwards session commands and schedule changes with the caller', async () => {
    service.commandSession.mockResolvedValue({ id: ID, status: 'paused' });
    expect(await api.commandRetentionSession(ID, 'pause', auth)).toEqual({ status: 200, data: { session: { id: ID, status: 'paused' } } });
    expect(service.commandSession).toHaveBeenCalledWith(ID, 'pause', actor);
    service.createSchedule.mockResolvedValue({ id: ID });
    expect((await api.createRetentionSchedule({ cron: '0 8 * * *', confirm: 'c' }, auth)).status).toBe(201);
    service.runScheduleNow.mockResolvedValue({ id: ID, status: 'running' });
    expect(await api.runRetentionSchedule(ID, auth)).toEqual({ status: 202, data: { session: { id: ID, status: 'running' } } });
    expect(service.runScheduleNow).toHaveBeenCalledWith(ID, actor);
  });
});
