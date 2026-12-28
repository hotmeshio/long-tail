import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../services/role/enforcement-cache', () => ({
  getEnforcingRoles: vi.fn(async () => new Set<string>()),
  getEnforcedFormSchema: vi.fn(async () => null),
}));

vi.mock('../../../services/escalation', () => ({
  getEscalation: vi.fn(),
  resolveEscalation: vi.fn(),
}));

vi.mock('../../../api/escalations/helpers', () => ({
  assertReadAccess: vi.fn(async () => null),
  assertWriteAccess: vi.fn(async () => null),
  assertLiveClaimant: vi.fn(() => null),
  getEscalationWriteScope: vi.fn(),
}));

vi.mock('../../../workers', () => ({
  createClient: vi.fn(),
}));

vi.mock('../../../services/task', () => ({
  getTask: vi.fn(),
}));

vi.mock('../../../services/user', () => ({
  getUser: vi.fn(async () => ({ email: 'u1@example.com' })),
  getUserByExternalId: vi.fn(),
  isSuperAdmin: vi.fn(),
}));

vi.mock('../../../services/config', () => ({
  getWorkflowConfig: vi.fn(async () => null),
}));

const strategy = vi.hoisted(() => ({ current: null as { onResolution: () => Promise<unknown> } | null }));
vi.mock('../../../services/escalation-strategy', () => ({ escalationStrategyRegistry: strategy }));

vi.mock('../../../services/yaml-workflow/deployer', () => ({
  getEngine: vi.fn(),
}));

import * as svc from '../../../services/escalation';
import * as userService from '../../../services/user';
import { createClient } from '../../../workers';
import { CAPABILITY_INVOKE_WORKFLOW, SYSTEM_TASK_QUEUE } from '../../../services/invocation-access';
import { resolveEscalation } from '../../../api/escalations/resolve';

const mockGet = vi.mocked(svc.getEscalation);
const mockResolve = vi.mocked(svc.resolveEscalation);
const mockGrants = vi.mocked(userService.getUserByExternalId);
const mockSuperAdmin = vi.mocked(userService.isSuperAdmin);
const mockStart = vi.fn();

const RESOLVER = { userId: 'member-1' };
const CREATOR = 'creator-1';
const MEMBER_GRANTS = { roles: [{ role: 'member', type: 'member' }] };
const SUPERADMIN_GRANTS = { roles: [{ role: 'superadmin', type: 'superadmin' }] };
const INPUT = { id: 'esc-1', resolverPayload: { approved: true } };

function makePending(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'esc-1',
    status: 'pending',
    role: 'member',
    workflow_id: null,
    task_queue: 'long-tail-examples',
    workflow_type: 'reviewContent',
    signal_key: null,
    assigned_to: null,
    created_by: null,
    metadata: {},
    envelope: '{}',
    resolver_payload: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createClient).mockReturnValue({ workflow: { start: mockStart } } as any);
  mockResolve.mockResolvedValue({ id: 'esc-1' } as any);
  mockGrants.mockResolvedValue(MEMBER_GRANTS as any);
  mockSuperAdmin.mockResolvedValue(false);
  strategy.current = null;
});

describe('resolveEscalation: the re-run is checked before anything starts', () => {
  it('refuses a stored row naming the system-authority workflow, starts nothing, and leaves it pending', async () => {
    mockGet.mockResolvedValue(makePending({ workflow_type: CAPABILITY_INVOKE_WORKFLOW, task_queue: SYSTEM_TASK_QUEUE }));
    const res = await resolveEscalation(INPUT, RESOLVER);
    expect(res.status).toBe(403);
    expect(mockStart).not.toHaveBeenCalled();
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('refuses a row whose creator is not a superadmin and named the system queue', async () => {
    mockGet.mockResolvedValue(makePending({ created_by: CREATOR, task_queue: SYSTEM_TASK_QUEUE }));
    const res = await resolveEscalation(INPUT, RESOLVER);
    expect(res.status).toBe(403);
    expect(mockSuperAdmin).toHaveBeenCalledWith(CREATOR);
    expect(mockStart).not.toHaveBeenCalled();
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('refuses a row whose creator no longer exists', async () => {
    mockGrants.mockResolvedValue(null as any);
    mockGet.mockResolvedValue(makePending({ created_by: CREATOR, workflow_type: CAPABILITY_INVOKE_WORKFLOW }));
    const res = await resolveEscalation(INPUT, RESOLVER);
    expect(res.status).toBe(403);
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('refuses before a strategy sends the row to triage', async () => {
    strategy.current = { onResolution: vi.fn(async () => ({ action: 'triage', triageEnvelope: {} })) };
    mockGet.mockResolvedValue(makePending({ workflow_type: CAPABILITY_INVOKE_WORKFLOW, task_queue: SYSTEM_TASK_QUEUE }));
    const res = await resolveEscalation(INPUT, RESOLVER);
    expect(res.status).toBe(403);
    expect(mockStart).not.toHaveBeenCalled();
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it("re-runs a workflow's own row, on the system queue too, as before", async () => {
    mockGet.mockResolvedValue(makePending({ workflow_type: 'mcpQuery', task_queue: SYSTEM_TASK_QUEUE }));
    const res = await resolveEscalation(INPUT, RESOLVER);
    expect(res.status).toBe(200);
    expect(mockStart).toHaveBeenCalledWith(expect.objectContaining({
      workflowName: 'mcpQuery', taskQueue: SYSTEM_TASK_QUEUE, workflowId: 'rerun-esc-1',
    }));
    expect(mockGrants).not.toHaveBeenCalled();
  });

  it('re-runs a created row whose creator may invoke its workflow', async () => {
    mockGet.mockResolvedValue(makePending({ created_by: CREATOR }));
    const res = await resolveEscalation(INPUT, RESOLVER);
    expect(res.status).toBe(200);
    expect(mockStart).toHaveBeenCalledTimes(1);
  });

  it('re-runs the system-authority workflow when creator and resolver are superadmins', async () => {
    mockGrants.mockResolvedValue(SUPERADMIN_GRANTS as any);
    mockSuperAdmin.mockResolvedValue(true);
    mockGet.mockResolvedValue(makePending({
      created_by: CREATOR, workflow_type: CAPABILITY_INVOKE_WORKFLOW, task_queue: SYSTEM_TASK_QUEUE,
    }));
    const res = await resolveEscalation(INPUT, RESOLVER);
    expect(res.status).toBe(200);
    expect(mockStart).toHaveBeenCalledTimes(1);
  });
});
