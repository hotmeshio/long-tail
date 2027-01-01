import { describe, it, expect, vi, beforeEach } from 'vitest';

// A release may carry a reading; a later resolve by id or signal key stamps
// reading_outcome. Without a reading both paths are what they were.

vi.mock('../../services/role/locked-facets', async (io) => ({
  ...(await io<typeof import('../../services/role/locked-facets')>()),
  getLockedFacets: vi.fn(async () => new Map()),
}));
vi.mock('../../services/role/enforcement-cache', () => ({
  getEnforcingRoles: vi.fn(async () => new Set<string>()),
  getEnforcedFormSchema: vi.fn(async () => null),
}));
vi.mock('../../services/escalation/resolver-validation', () => ({
  assessResolverPayload: vi.fn(async () => ({ violation: null, facets: {} })),
  checkResolverPayload: vi.fn(async () => null),
  toValidationErrorBody: vi.fn(),
}));
vi.mock('../../services/escalation');
vi.mock('../../services/user');
vi.mock('../../services/task');
vi.mock('../../services/escalation-strategy', () => ({ escalationStrategyRegistry: { current: null } }));
vi.mock('../../services/yaml-workflow/deployer', () => ({ getEngine: vi.fn() }));
vi.mock('../../workers', () => ({ createClient: () => ({ workflow: { getHandle: vi.fn(), start: vi.fn() } }) }));

import * as escalationService from '../../services/escalation';
import * as userService from '../../services/user';
import { releaseEscalation } from '../../api/escalations/claim';
import { resolveEscalation, resolveBySignalKey } from '../../api/escalations/resolve';

const svc = vi.mocked(escalationService);
const AUTH = { userId: 'agent-1' };
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const READING = { payload: { decision: 'approve' }, note: 'date unclear' };
const ROW: any = { id: ID, status: 'pending', role: 'reviewing', signal_key: 's1', assigned_to: 'agent-1', metadata: {} };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(userService.hasGlobalEscalationAccess).mockResolvedValue(true);
  svc.getEscalation.mockResolvedValue(ROW);
  svc.getEscalationBySignalKey.mockResolvedValue(ROW);
  svc.releaseEscalation.mockResolvedValue(ROW);
  svc.releaseWithReading.mockResolvedValue(ROW);
  svc.resolveEscalation.mockResolvedValue(ROW);
});

describe('release with a reading', () => {
  it('writes the release and the reading in one call', async () => {
    const result = await releaseEscalation({ id: ID, reading: READING }, AUTH);
    expect(result.status).toBe(200);
    expect(svc.releaseWithReading).toHaveBeenCalledWith(ID, 'agent-1', READING, { quiet: false });
    expect(svc.releaseEscalation).not.toHaveBeenCalled();
  });

  it('a release without a reading takes the SDK release as before', async () => {
    await releaseEscalation({ id: ID }, AUTH);
    expect(svc.releaseEscalation).toHaveBeenCalledWith(ID, 'agent-1', { quiet: false });
    expect(svc.releaseWithReading).not.toHaveBeenCalled();
  });

  it('an unusable reading is a 400 and nothing is released', async () => {
    const result = await releaseEscalation({ id: ID, reading: { score: 1 } as any }, AUTH);
    expect(result).toEqual({ status: 400, error: 'reading has unknown key(s): score' });
    expect(svc.releaseWithReading).not.toHaveBeenCalled();
  });

  it('a caller without the claim gets 409', async () => {
    svc.releaseWithReading.mockResolvedValue(null);
    expect((await releaseEscalation({ id: ID, reading: READING }, AUTH)).status).toBe(409);
  });
});

describe('resolve after a reading', () => {
  const held = { ...ROW, metadata: { reading: { ...READING, by: 'agent-1' } } };

  it('stamps agreed when the person keeps the proposal', async () => {
    svc.getEscalation.mockResolvedValue(held);
    await resolveEscalation({ id: ID, resolverPayload: { decision: 'approve' } }, { userId: 'person-1' });
    expect(svc.resolveEscalation.mock.calls[0][2]).toMatchObject({ reading_outcome: 'agreed', resolved_by: 'person-1' });
  });

  it('stamps overridden by signal key, over a caller-supplied value', async () => {
    svc.getEscalationBySignalKey.mockResolvedValue(held);
    await resolveBySignalKey(
      { signalKey: 's1', resolverPayload: { decision: 'reject' }, metadata: { reading_outcome: 'agreed' } }, { userId: 'person-1' },
    );
    expect(svc.resolveEscalation.mock.calls[0][2]).toMatchObject({ reading_outcome: 'overridden' });
  });

  it('a row without a reading gets no stamp', async () => {
    await resolveEscalation({ id: ID, resolverPayload: { decision: 'approve' } }, { userId: 'person-1' });
    expect(svc.resolveEscalation.mock.calls[0][2]).not.toHaveProperty('reading_outcome');
  });
});
