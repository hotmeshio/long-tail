import { describe, it, expect, vi, beforeEach } from 'vitest';

// Batch and accumulator surfaces refuse a patch that changes a locked facet,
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
import {
  resolveBatchItem, resolveBatchItemBySignalKey, resolveBatchItemByMetadata,
} from '../../api/escalations/resolve-batch';
import {
  accumulateItem, accumulateItemBySignalKey, accumulateItemByMetadata,
} from '../../api/escalations/accumulate';

const svc = vi.mocked(escalationService);
const AUTH = { userId: 'user-uuid' };
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BATCH: any = { id: ID, status: 'pending', role: 'intake', signal_key: 's1',
  metadata: { orderId: 'A1', batch_pending: ['left'] } };
const BIN: any = { id: ID, status: 'pending', role: 'intake', signal_key: 's1',
  metadata: { orderId: 'A1', accumulate_count: 0 }, envelope: JSON.stringify({ accumulate_items: {} }) };
const CHANGE = { orderId: 'B2' };

function expectRefused(result: { status: number; error?: string }): void {
  expect(result.status).toBe(422);
  expect(result.error).toContain('metadata.orderId');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(userService.hasGlobalEscalationAccess).mockResolvedValue(true);
});

describe('locked facets on batch items', () => {
  beforeEach(() => {
    svc.getEscalation.mockResolvedValue(BATCH);
    svc.getEscalationBySignalKey.mockResolvedValue(BATCH);
  });

  it('by id', async () => {
    expectRefused(await resolveBatchItem({ id: ID, itemKey: 'left', resolverPayload: {}, metadata: CHANGE }, AUTH));
    expect(svc.resolveBatchItem).not.toHaveBeenCalled();
  });

  it('by signal key', async () => {
    expectRefused(await resolveBatchItemBySignalKey({ signalKey: 's1', itemKey: 'left', resolverPayload: {}, metadata: CHANGE }, AUTH));
    expect(svc.resolveBatchItemBySignalKey).not.toHaveBeenCalled();
  });

  it('by metadata', async () => {
    expectRefused(await resolveBatchItemByMetadata({ key: 'companyId', value: 'c1', itemKey: 'left', resolverPayload: {}, metadata: CHANGE }, AUTH));
    expect(svc.resolveBatchItemByMetadata).not.toHaveBeenCalled();
  });
});

describe('locked facets on accumulators', () => {
  beforeEach(() => {
    svc.getEscalation.mockResolvedValue(BIN);
    svc.getEscalationBySignalKey.mockResolvedValue(BIN);
  });

  it('by id', async () => {
    expectRefused(await accumulateItem({ id: ID, itemKey: 'u1', metadata: CHANGE }, AUTH));
    expect(svc.accumulateItem).not.toHaveBeenCalled();
  });

  it('by signal key', async () => {
    expectRefused(await accumulateItemBySignalKey({ signalKey: 's1', itemKey: 'u1', metadata: CHANGE }, AUTH));
    expect(svc.accumulateItemBySignalKey).not.toHaveBeenCalled();
  });

  it('by metadata, unless a container facet pins the value', async () => {
    expectRefused(await accumulateItemByMetadata({ key: 'companyId', value: 'c1', itemKey: 'u1', metadata: CHANGE }, AUTH));
    expect(svc.accumulateItemByMetadata).not.toHaveBeenCalled();
    const pinned = await accumulateItemByMetadata(
      { key: 'companyId', value: 'c1', itemKey: 'u1', metadata: { orderId: 'A1' }, container: { facets: { orderId: 'A1' } } },
      AUTH,
    );
    expect(pinned.status).not.toBe(422);
  });
});
