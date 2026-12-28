import { describe, it, expect, vi, beforeEach } from 'vitest';

// Caller options pass through to the start call, and the fields that decide
// where a workflow runs and as whom are set by the service.
const mocks = vi.hoisted(() => ({
  getWorkflowConfig: vi.fn(),
  resolvePrincipal: vi.fn(),
  start: vi.fn(),
}));
vi.mock('../../services/config', () => ({ getWorkflowConfig: mocks.getWorkflowConfig }));
vi.mock('../../services/user', () => ({ getUser: vi.fn(), getUserByExternalId: vi.fn() }));
vi.mock('../../services/iam/principal', () => ({ resolvePrincipal: mocks.resolvePrincipal }));
vi.mock('../../workers', () => ({ createClient: () => ({ workflow: { start: mocks.start } }) }));

import { invokeWorkflow } from '../../services/workflow-invocation';
import { SYSTEM_TASK_QUEUE } from '../../services/invocation-access';

const ME = '11111111-1111-4111-8111-111111111111';
const SOMEONE_ELSE = '22222222-2222-4222-8222-222222222222';
const WORKFLOW = 'reviewOrder';
const CONFIGURED_QUEUE = 'orders';
const CONFIG = { workflow_type: WORKFLOW, task_queue: CONFIGURED_QUEUE, invocable: true, invocation_roles: [], roles: [], consumes: [] };

const invoke = (options?: Record<string, any>) =>
  invokeWorkflow({ workflowType: WORKFLOW, data: { orderId: '42' }, options, auth: { userId: ME } });
const started = () => mocks.start.mock.calls[0][0];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getWorkflowConfig.mockResolvedValue(CONFIG);
  mocks.resolvePrincipal.mockResolvedValue({ id: ME, type: 'user', roles: [] });
});

describe('invokeWorkflow: caller options never choose the queue, the workflow or the identity', () => {
  it('starts on the configured queue whatever queue the options name', async () => {
    await invoke({ taskQueue: SYSTEM_TASK_QUEUE });
    expect(started().taskQueue).toBe(CONFIGURED_QUEUE);
  });

  it('starts the invoked workflow whatever workflow the options name', async () => {
    await invoke({ workflowName: 'capabilityInvoke' });
    expect(started().workflowName).toBe(WORKFLOW);
  });

  it('passes the built envelope as the one argument whatever args the options carry', async () => {
    await invoke({ args: [{ lt: { userId: SOMEONE_ELSE } }] });
    expect(started().args).toEqual([expect.objectContaining({ data: { orderId: '42' }, lt: expect.objectContaining({ userId: ME }) })]);
  });

  it('ignores an identity override placed in the options', async () => {
    await invoke({ executeAs: SOMEONE_ELSE });
    expect(started().args[0].lt.userId).toBe(ME);
    expect(mocks.resolvePrincipal).not.toHaveBeenCalledWith(SOMEONE_ELSE);
  });

  it('keeps inbound signals off whatever the options ask', async () => {
    await invoke({ signalIn: true });
    expect(started().signalIn).toBe(false);
  });

  it('honors the caller workflow id, expiry and entity', async () => {
    const { workflowId } = await invoke({ workflowId: 'pipe-42', expire: 60, entity: 'orderPipeline' });
    expect(workflowId).toBe('pipe-42');
    expect(started()).toMatchObject({ workflowId: 'pipe-42', expire: 60, entity: 'orderPipeline' });
  });
});
