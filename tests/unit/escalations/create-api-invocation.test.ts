import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../services/escalation', () => ({
  createEscalation: vi.fn(),
}));

vi.mock('../../../services/role', () => ({
  getRoleMetadataSchema: vi.fn(),
}));

vi.mock('../../../api/escalations/helpers', () => ({
  assertQueueManageAccess: vi.fn(),
}));

vi.mock('../../../services/user', () => ({
  isSuperAdmin: vi.fn(),
  getUserByExternalId: vi.fn(),
}));

vi.mock('../../../services/config', () => ({
  getWorkflowConfig: vi.fn(),
}));

import * as svc from '../../../services/escalation';
import * as userService from '../../../services/user';
import * as configService from '../../../services/config';
import { assertQueueManageAccess } from '../../../api/escalations/helpers';
import { CAPABILITY_INVOKE_WORKFLOW, SYSTEM_TASK_QUEUE } from '../../../services/invocation-access';
import { createEscalation } from '../../../api/escalations/create';

const mockCreate = vi.mocked(svc.createEscalation);
const mockSuperAdmin = vi.mocked(userService.isSuperAdmin);
const mockGetUser = vi.mocked(userService.getUserByExternalId);
const mockConfig = vi.mocked(configService.getWorkflowConfig);

const MEMBER = { userId: 'member-1' };
const ROLE = 'member';
const GATED_WORKFLOW = 'reviewContent';
const OPEN_WORKFLOW = 'kitchenSink';
const OPEN_QUEUE = 'long-tail-examples';

const grants = (...roles: Array<{ role: string; type: string }>) => mockGetUser.mockResolvedValue({ roles } as any);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(assertQueueManageAccess).mockResolvedValue(null as any);
  mockCreate.mockResolvedValue({ id: 'esc-1' } as any);
  mockSuperAdmin.mockResolvedValue(false);
  mockConfig.mockImplementation(async (type: string) => (
    type === GATED_WORKFLOW ? { invocation_roles: ['reviewer'] } : null
  ) as any);
  grants({ role: ROLE, type: 'member' });
});

describe('createEscalation: a named workflow is an invocation request', () => {
  it('refuses a member naming the system-authority workflow on the system queue', async () => {
    const res = await createEscalation({
      type: 'qa',
      role: ROLE,
      workflow_type: CAPABILITY_INVOKE_WORKFLOW,
      task_queue: SYSTEM_TASK_QUEUE,
      envelope: JSON.stringify({ data: { serverId: 'long-tail-admin', toolName: 'create_topic', arguments: {} } }),
    }, MEMBER);
    expect(res.status).toBe(403);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('refuses a workflow whose invocation roles the caller does not hold', async () => {
    const res = await createEscalation({ type: 'qa', role: ROLE, workflow_type: GATED_WORKFLOW, task_queue: OPEN_QUEUE }, MEMBER);
    expect(res.status).toBe(403);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('refuses the system queue to a member even for a workflow open to everyone', async () => {
    const res = await createEscalation({ type: 'qa', role: ROLE, workflow_type: OPEN_WORKFLOW, task_queue: SYSTEM_TASK_QUEUE }, MEMBER);
    expect(res.status).toBe(403);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('refuses an envelope carrying the certified flag or an acting identity', async () => {
    for (const envelope of [{ metadata: { certified: true } }, { lt: { userId: 'admin-1' } }]) {
      const res = await createEscalation({ type: 'qa', role: ROLE, envelope: JSON.stringify(envelope) }, MEMBER);
      expect(res.status).toBe(400);
    }
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('refuses a signal target in metadata, for a superadmin too', async () => {
    mockSuperAdmin.mockResolvedValue(true);
    const res = await createEscalation({ type: 'qa', role: ROLE, metadata: { orderId: 'o-1', signal_id: 'sig-1' } }, MEMBER);
    expect(res.status).toBe(400);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('lets a superadmin store the system-authority workflow on the system queue', async () => {
    grants({ role: 'superadmin', type: 'superadmin' });
    mockSuperAdmin.mockResolvedValue(true);
    const res = await createEscalation(
      { type: 'qa', role: ROLE, workflow_type: CAPABILITY_INVOKE_WORKFLOW, task_queue: SYSTEM_TASK_QUEUE },
      MEMBER,
    );
    expect(res.status).toBe(201);
  });

  it('stores a workflow the caller may invoke and records the caller as creator', async () => {
    const res = await createEscalation({ type: 'qa', role: ROLE, workflow_type: OPEN_WORKFLOW, task_queue: OPEN_QUEUE }, MEMBER);
    expect(res.status).toBe(201);
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      workflow_type: OPEN_WORKFLOW, task_queue: OPEN_QUEUE, created_by: MEMBER.userId,
    }));
  });

  it('records the creator on a row that names no workflow', async () => {
    await createEscalation({ type: 'qa', role: ROLE }, MEMBER);
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ created_by: MEMBER.userId }));
  });
});
