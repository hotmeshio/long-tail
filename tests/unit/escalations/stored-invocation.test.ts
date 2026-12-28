import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../services/user', () => ({
  isSuperAdmin: vi.fn(),
}));

vi.mock('../../../services/workflow-invocation', async () => {
  class InvocationError extends Error {
    constructor(message: string, public readonly statusCode: number) {
      super(message);
    }
  }
  return { InvocationError, checkInvocationRoles: vi.fn() };
});

import * as userService from '../../../services/user';
import { checkInvocationRoles, InvocationError } from '../../../services/workflow-invocation';
import { CAPABILITY_INVOKE_WORKFLOW, SYSTEM_TASK_QUEUE } from '../../../services/invocation-access';
import {
  refuseStoredInvocation, refuseRerun, refuseSignalTarget, PLATFORM_METADATA_KEYS,
} from '../../../api/escalations/stored-invocation';

const mockSuperAdmin = vi.mocked(userService.isSuperAdmin);
const mockCheck = vi.mocked(checkInvocationRoles);

const MEMBER = { userId: 'member-1' };
const CREATOR = 'creator-1';
const OPEN_WORKFLOW = 'reviewContent';
const OPEN_QUEUE = 'long-tail-examples';
const INSUFFICIENT = 'Insufficient role for invocation';

const refuseFor = (...userIds: string[]) => mockCheck.mockImplementation(async (_type, userId) => {
  if (userIds.includes(userId)) throw new InvocationError(INSUFFICIENT, 403);
});

beforeEach(() => {
  vi.clearAllMocks();
  mockCheck.mockResolvedValue(undefined);
  mockSuperAdmin.mockResolvedValue(false);
});

describe('refuseStoredInvocation', () => {
  it('passes a row that names no workflow, queue or platform key, with no lookups', async () => {
    expect(await refuseStoredInvocation({ envelope: JSON.stringify({ data: { a: 1 } }) }, MEMBER)).toBeNull();
    expect(mockCheck).not.toHaveBeenCalled();
    expect(mockSuperAdmin).not.toHaveBeenCalled();
  });

  it('checks a named workflow against the caller, as a direct invocation would', async () => {
    expect(await refuseStoredInvocation({ workflow_type: OPEN_WORKFLOW, task_queue: OPEN_QUEUE }, MEMBER)).toBeNull();
    expect(mockCheck).toHaveBeenCalledWith(OPEN_WORKFLOW, MEMBER.userId);
  });

  it('refuses a workflow the caller may not invoke with the invocation status', async () => {
    refuseFor(MEMBER.userId);
    const res = await refuseStoredInvocation({ workflow_type: CAPABILITY_INVOKE_WORKFLOW, task_queue: OPEN_QUEUE }, MEMBER);
    expect(res?.status).toBe(403);
    expect(res?.error).toContain(CAPABILITY_INVOKE_WORKFLOW);
  });

  it('refuses the system queue to a caller who is not a superadmin, with or without a workflow', async () => {
    expect((await refuseStoredInvocation({ task_queue: SYSTEM_TASK_QUEUE }, MEMBER))?.status).toBe(403);
    expect((await refuseStoredInvocation({ workflow_type: OPEN_WORKFLOW, task_queue: SYSTEM_TASK_QUEUE }, MEMBER))?.status).toBe(403);
  });

  it('lets a superadmin name the system queue', async () => {
    mockSuperAdmin.mockResolvedValue(true);
    expect(await refuseStoredInvocation({ workflow_type: OPEN_WORKFLOW, task_queue: SYSTEM_TASK_QUEUE }, MEMBER)).toBeNull();
  });

  it('refuses an envelope that sets the acting identity or the certified flag', async () => {
    const forged = [{ lt: { userId: 'someone-else' } }, { metadata: { certified: true } }, { metadata: { certified: false } }];
    for (const envelope of forged) {
      const res = await refuseStoredInvocation({ envelope: JSON.stringify(envelope) }, MEMBER);
      expect(res?.status).toBe(400);
    }
  });

  it('refuses metadata that names a signal target, before any lookup', async () => {
    const targets = [
      { [PLATFORM_METADATA_KEYS.SIGNAL_ID]: 'sig-1' },
      { [PLATFORM_METADATA_KEYS.SIGNAL_ROUTING]: { signalId: 'sig-1', workflowId: 'wf-1', taskQueue: OPEN_QUEUE } },
    ];
    for (const metadata of targets) {
      const res = await refuseStoredInvocation({ workflow_type: OPEN_WORKFLOW, metadata }, MEMBER);
      expect(res?.status).toBe(400);
      expect(res?.error).toContain(Object.keys(metadata)[0]);
    }
    expect(mockCheck).not.toHaveBeenCalled();
  });

  it('passes metadata that carries only facets', async () => {
    expect(await refuseStoredInvocation({ metadata: { orderId: 'o-1', signal: 'ready' } }, MEMBER)).toBeNull();
  });

  it('refuses a workflow or queue that is not a non-empty string', async () => {
    expect((await refuseStoredInvocation({ workflow_type: ['capabilityInvoke'] }, MEMBER))?.status).toBe(400);
    expect((await refuseStoredInvocation({ task_queue: { name: SYSTEM_TASK_QUEUE } }, MEMBER))?.status).toBe(400);
    expect((await refuseStoredInvocation({ workflow_type: '' }, MEMBER))?.status).toBe(400);
  });

  it('surfaces a lookup failure instead of treating it as a pass', async () => {
    mockCheck.mockRejectedValue(new Error('db down'));
    await expect(refuseStoredInvocation({ workflow_type: OPEN_WORKFLOW }, MEMBER)).rejects.toThrow('db down');
  });
});

describe('refuseRerun', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    workflow_type: OPEN_WORKFLOW, task_queue: OPEN_QUEUE, created_by: null, ...overrides,
  }) as any;

  it("passes a workflow's own row, which has no creator, with no lookups", async () => {
    expect(await refuseRerun(row({ task_queue: SYSTEM_TASK_QUEUE }), MEMBER)).toBeNull();
    expect(mockCheck).not.toHaveBeenCalled();
    expect(mockSuperAdmin).not.toHaveBeenCalled();
  });

  it("checks the creator's live grants, not the resolver's", async () => {
    refuseFor(CREATOR);
    const res = await refuseRerun(row({ created_by: CREATOR }), MEMBER);
    expect(res?.status).toBe(403);
    expect(mockCheck).toHaveBeenCalledWith(OPEN_WORKFLOW, CREATOR);
  });

  it('passes a created row whose creator may still invoke its workflow', async () => {
    expect(await refuseRerun(row({ created_by: CREATOR }), MEMBER)).toBeNull();
  });

  it('refuses the system queue on a row whose creator is not a superadmin', async () => {
    const res = await refuseRerun(row({ created_by: CREATOR, task_queue: SYSTEM_TASK_QUEUE }), MEMBER);
    expect(res?.status).toBe(403);
    expect(mockSuperAdmin).toHaveBeenCalledWith(CREATOR);
  });

  it('checks the resolver of a system-authority workflow on a row with no creator', async () => {
    refuseFor(MEMBER.userId);
    const res = await refuseRerun(row({ workflow_type: CAPABILITY_INVOKE_WORKFLOW, task_queue: SYSTEM_TASK_QUEUE }), MEMBER);
    expect(res?.status).toBe(403);
    expect(mockCheck).toHaveBeenCalledWith(CAPABILITY_INVOKE_WORKFLOW, MEMBER.userId);
  });

  it('checks both the creator and the resolver of a system-authority workflow', async () => {
    mockSuperAdmin.mockResolvedValue(true);
    refuseFor(MEMBER.userId);
    const res = await refuseRerun(row({ workflow_type: CAPABILITY_INVOKE_WORKFLOW, created_by: CREATOR }), MEMBER);
    expect(res?.status).toBe(403);
    expect(mockCheck).toHaveBeenCalledWith(CAPABILITY_INVOKE_WORKFLOW, CREATOR);
  });
});

describe('refuseSignalTarget', () => {
  it('passes absent metadata and metadata that names no signal target', () => {
    expect(refuseSignalTarget(undefined)).toBeNull();
    expect(refuseSignalTarget({ orderId: 'order-1' })).toBeNull();
  });

  it.each(Object.values(PLATFORM_METADATA_KEYS))('refuses metadata.%s with 400, naming the key', (key) => {
    const res = refuseSignalTarget({ orderId: 'order-1', [key]: 'sig-1' });
    expect(res?.status).toBe(400);
    expect(res?.error).toContain(`metadata.${key}`);
  });

  it('refuses a null signal target, which would clear the one a workflow wrote', () => {
    expect(refuseSignalTarget({ [PLATFORM_METADATA_KEYS.SIGNAL_ID]: null })?.status).toBe(400);
  });
});
