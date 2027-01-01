import { describe, it, expect, vi, beforeEach } from 'vitest';

// Claim and resolve surfaces refuse a patch that changes a locked facet,
// before any write. The rules themselves: escalations-locked-facets.test.ts.

vi.mock('../../services/role/locked-facets', async (io) => ({
  ...(await io<typeof import('../../services/role/locked-facets')>()),
  getLockedFacets: vi.fn(async () => new Map([['intake', ['orderId']]])),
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
import { claimEscalation } from '../../api/escalations/claim';
import { resolveEscalation, resolveBySignalKey, resolveByIds, resolveAllOrNone } from '../../api/escalations/resolve';
import { claimByMetadata, resolveByMetadata } from '../../api/escalations/metadata';

const svc = vi.mocked(escalationService);
const AUTH = { userId: 'user-uuid' };
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ROW: any = { id: ID, status: 'pending', role: 'intake', signal_key: 's1', metadata: { orderId: 'A1' } };
const CHANGE = { orderId: 'B2' };

function expectRefused(result: { status: number; error?: string }): void {
  expect(result.status).toBe(422);
  expect(result.error).toContain('metadata.orderId');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(userService.hasGlobalEscalationAccess).mockResolvedValue(true);
  svc.getEscalation.mockResolvedValue(ROW);
  svc.getEscalationBySignalKey.mockResolvedValue(ROW);
  svc.getEscalationsByIds.mockResolvedValue([ROW]);
});

describe('locked facets on claim and resolve', () => {
  it('claim by id with a patch', async () => {
    expectRefused(await claimEscalation({ id: ID, metadata: CHANGE }, AUTH));
    expect(svc.claimAssertedById).not.toHaveBeenCalled();
  });

  it('claim by id repeating the locked value still claims', async () => {
    svc.claimAssertedById.mockResolvedValue({ escalation: ROW, isExtension: false } as any);
    expect((await claimEscalation({ id: ID, metadata: { orderId: 'A1' } }, AUTH)).status).toBe(200);
  });

  it('resolve by id', async () => {
    expectRefused(await resolveEscalation({ id: ID, resolverPayload: {}, metadata: CHANGE }, AUTH));
    expect(svc.resolveEscalation).not.toHaveBeenCalled();
  });

  it('resolve by signal key', async () => {
    expectRefused(await resolveBySignalKey({ signalKey: 's1', resolverPayload: {}, metadata: CHANGE }, AUTH));
    expect(svc.resolveEscalation).not.toHaveBeenCalled();
  });

  it('resolve by ids', async () => {
    expectRefused(await resolveByIds({ ids: [ID], resolverPayload: {}, metadata: CHANGE }, AUTH));
    expect(svc.resolveEscalationsByIds).not.toHaveBeenCalled();
  });

  it('resolve all or none', async () => {
    expectRefused(await resolveAllOrNone({ items: [{ id: ID, resolverPayload: {} }], metadata: CHANGE }, AUTH));
    expect(svc.resolveEscalationsAllOrNone).not.toHaveBeenCalled();
  });

  it('claim by metadata unless the selection pins the value', async () => {
    expectRefused(await claimByMetadata({ key: 'companyId', value: 'c1', metadata: CHANGE }, AUTH));
    expect(svc.claimByMetadata).not.toHaveBeenCalled();
    svc.claimByMetadata.mockResolvedValue({ escalation: ROW, isExtension: false, candidatesExist: 1 } as any);
    expect((await claimByMetadata({ key: 'orderId', value: 'A1', metadata: { orderId: 'A1' } }, AUTH)).status).toBe(200);
  });

  it('resolve by metadata unless the selection pins the value', async () => {
    expectRefused(await resolveByMetadata({ key: 'companyId', value: 'c1', resolverPayload: {}, metadata: CHANGE }, AUTH));
    expect(svc.resolveByMetadataAtomic).not.toHaveBeenCalled();
  });

  it('a patch without locked keys takes today\'s path', async () => {
    svc.resolveEscalation.mockResolvedValue(ROW);
    expect((await resolveEscalation({ id: ID, resolverPayload: {}, metadata: { note: 'x' } }, AUTH)).status).toBe(200);
  });
});
