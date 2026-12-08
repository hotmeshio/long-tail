/**
 * Embedded forms: a row's own form in `metadata.form_schema` (the original
 * location) behaves exactly as before, a form in `envelope.form_schema`
 * behaves the same way, and a row carrying both behaves as metadata-only.
 * Each case runs once per location.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockEnforcing = vi.fn();
const mockRoleForm = vi.fn();
vi.mock('../../services/role/enforcement-cache', () => ({
  getEnforcingRoles: (...args: any[]) => mockEnforcing(...args),
  getEnforcedFormSchema: (...args: any[]) => mockRoleForm(...args),
}));
vi.mock('../../services/escalation');
vi.mock('../../services/user');
vi.mock('../../services/task');
vi.mock('../../services/escalation-strategy', () => ({ escalationStrategyRegistry: { current: null } }));
vi.mock('../../services/yaml-workflow/deployer', () => ({ getEngine: vi.fn() }));
vi.mock('../../lib/events/publish', () => ({ publishEscalationEvent: vi.fn() }));
vi.mock('../../services/iam/ephemeral', () => ({
  storeEphemeral: vi.fn(async () => 'eph-uuid-1'),
  formatEphemeralToken: (uuid: string, label: string) => `eph:v1:${label}:${uuid}`,
}));
const mockSignal = vi.fn();
vi.mock('../../workers', () => ({
  createClient: () => ({ workflow: { getHandle: vi.fn(async () => ({ signal: mockSignal })) } }),
}));

import * as escalationService from '../../services/escalation';
import * as userService from '../../services/user';
import { resolveEscalation } from '../../api/escalations/resolve';
import { checkResolverPayload } from '../../services/escalation/resolver-validation';

const ROLE_FORM = { required: ['status'], properties: { status: { type: 'string' } } };
const ROW_FORM = { required: ['ack'], properties: { ack: { type: 'boolean' }, secret: { type: 'string', format: 'password' } } };
const OTHER_FORM = { required: ['other'], properties: { other: { type: 'string' } } };
const ROUTING = { signalId: 'sig-1', workflowId: 'wf-routed', taskQueue: 'q', workflowType: 't', engine: 'durable' };

/** One row per location: the form in metadata, or in the envelope. */
const LOCATIONS = {
  metadata: (form: object, md: Record<string, unknown> = {}) => ({ metadata: { ...md, form_schema: form }, envelope: '{}' }),
  envelope: (form: object, md: Record<string, unknown> = {}) => ({ metadata: md, envelope: JSON.stringify({ form_schema: form }) }),
};

function row(where: keyof typeof LOCATIONS, form: object, md?: Record<string, unknown>): any {
  return {
    id: 'esc-uuid', status: 'pending', role: 'station-a', workflow_id: 'wf-1',
    workflow_type: 'orderPipeline', task_queue: 'order-pipeline', escalation_payload: null,
    ...LOCATIONS[where](form, md),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockEnforcing.mockResolvedValue(new Set(['station-a']));
  mockRoleForm.mockResolvedValue(ROLE_FORM);
  vi.mocked(userService.hasGlobalEscalationAccess).mockResolvedValue(true);
  vi.mocked(userService.getUserRoles).mockResolvedValue([]);
});

describe.each(Object.keys(LOCATIONS) as Array<keyof typeof LOCATIONS>)('a form embedded in %s', (where) => {
  it('is enforced in place of the role form', async () => {
    const report = await checkResolverPayload(row(where, ROW_FORM), {});
    expect(report!.violations).toEqual([{ field: 'ack', message: 'Required' }]);
    expect(mockRoleForm).not.toHaveBeenCalled();
  });

  it('passes a payload that fits it', async () => {
    expect(await checkResolverPayload(row(where, ROW_FORM), { ack: true })).toBeNull();
  });

  it('masks its password fields before the payload is signalled or stored', async () => {
    vi.mocked(escalationService.getEscalation).mockResolvedValue(row(where, ROW_FORM, { signal_routing: ROUTING }));
    vi.mocked(escalationService.resolveEscalation).mockResolvedValue({ ...row(where, ROW_FORM), status: 'resolved' });
    const result = await resolveEscalation({ id: 'esc-uuid', resolverPayload: { ack: true, secret: 'hunter2' } }, { userId: 'user-uuid' });
    expect(result.status).toBe(200);
    expect(mockSignal.mock.calls[0][1].secret).toBe('eph:v1:secret:eph-uuid-1');
    const [, persisted] = vi.mocked(escalationService.resolveEscalation).mock.calls[0];
    expect(persisted.secret).toBe('eph:v1:secret:eph-uuid-1');
  });
});

describe('a row embedding in both places', () => {
  const both = () => ({ ...row('metadata', ROW_FORM), envelope: JSON.stringify({ form_schema: OTHER_FORM }) });

  it('is enforced against metadata.form_schema, as before', async () => {
    const report = await checkResolverPayload(both(), {});
    expect(report!.violations).toEqual([{ field: 'ack', message: 'Required' }]);
  });

  it('masks by metadata.form_schema, as before', async () => {
    vi.mocked(escalationService.getEscalation).mockResolvedValue({ ...both(), metadata: { form_schema: ROW_FORM, signal_routing: ROUTING } });
    vi.mocked(escalationService.resolveEscalation).mockResolvedValue({ ...both(), status: 'resolved' });
    await resolveEscalation({ id: 'esc-uuid', resolverPayload: { ack: true, secret: 'hunter2' } }, { userId: 'user-uuid' });
    expect(mockSignal.mock.calls[0][1].secret).toBe('eph:v1:secret:eph-uuid-1');
  });
});

describe('a row embedding no form', () => {
  it('is enforced against the role form, as before', async () => {
    const plain = { ...row('envelope', ROW_FORM), envelope: JSON.stringify({ formDefaults: { status: 'done' } }) };
    const report = await checkResolverPayload(plain, {});
    expect(report!.violations).toEqual([{ field: 'status', message: 'Required' }]);
    expect(mockRoleForm).toHaveBeenCalledWith('station-a', null);
  });
});
