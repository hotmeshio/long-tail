import { describe, it, expect, vi, beforeEach } from 'vitest';

// A workflow config is a standing invocation: its schedule starts the workflow
// on its queue, with its envelope, as its execute_as.
const mocks = vi.hoisted(() => ({
  isSuperAdmin: vi.fn(async () => false),
  assertMayActAs: vi.fn(async () => undefined),
}));
vi.mock('../../../services/user', () => ({ isSuperAdmin: mocks.isSuperAdmin }));
vi.mock('../../../services/workflow-invocation', async (io) => ({
  ...(await io<any>()), assertMayActAs: mocks.assertMayActAs,
}));

import { assertMayConfigureWorkflow } from '../../../services/config/authority';
import { CAPABILITY_INVOKE_WORKFLOW, SYSTEM_TASK_QUEUE } from '../../../services/invocation-access';

const ME = 'caller';
const OWN_WORKFLOW = 'reviewContent';
const OWN_QUEUE = 'long-tail-examples';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isSuperAdmin.mockResolvedValue(false);
});

describe('assertMayConfigureWorkflow', () => {
  it('a superadmin may configure anything', async () => {
    mocks.isSuperAdmin.mockResolvedValue(true);
    await expect(assertMayConfigureWorkflow(ME, {
      workflow_type: CAPABILITY_INVOKE_WORKFLOW, task_queue: SYSTEM_TASK_QUEUE, envelope_schema: { lt: { principal: {} } },
    })).resolves.toBeUndefined();
    expect(mocks.assertMayActAs).not.toHaveBeenCalled();
  });

  it('refuses a system-authority workflow, whatever queue it names', async () => {
    await expect(assertMayConfigureWorkflow(ME, { workflow_type: CAPABILITY_INVOKE_WORKFLOW, task_queue: OWN_QUEUE }))
      .rejects.toMatchObject({ statusCode: 403 });
  });

  it('refuses the system task queue', async () => {
    await expect(assertMayConfigureWorkflow(ME, { workflow_type: OWN_WORKFLOW, task_queue: SYSTEM_TASK_QUEUE }))
      .rejects.toMatchObject({ statusCode: 403 });
  });

  it('refuses an envelope that names the acting identity', async () => {
    await expect(assertMayConfigureWorkflow(ME, {
      workflow_type: OWN_WORKFLOW, task_queue: OWN_QUEUE, envelope_schema: { data: {}, lt: { principal: { id: 'root' } } },
    })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('an execute_as must pass the act-as rule', async () => {
    await assertMayConfigureWorkflow(ME, { workflow_type: OWN_WORKFLOW, task_queue: OWN_QUEUE, execute_as: 'svc-bot' });
    expect(mocks.assertMayActAs).toHaveBeenCalledWith(ME, 'svc-bot');
  });

  it('allows an ordinary config with an envelope and no identity', async () => {
    await expect(assertMayConfigureWorkflow(ME, {
      workflow_type: OWN_WORKFLOW, task_queue: null, execute_as: null, envelope_schema: { data: { a: 1 }, metadata: {} },
    })).resolves.toBeUndefined();
    expect(mocks.assertMayActAs).not.toHaveBeenCalled();
  });
});
