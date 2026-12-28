import { describe, it, expect, vi, beforeEach } from 'vitest';

// A metadata patch on a pending row follows the create rule: it never names
// the running workflow a resolution signals. Every patching entry point
// refuses before it reads or writes a row.
vi.mock('../../services/role/enforcement-cache', () => ({
  getEnforcingRoles: vi.fn(async () => new Set<string>()),
  getEnforcedFormSchema: vi.fn(async () => null),
}));
vi.mock('../../services/escalation');
vi.mock('../../services/user');
vi.mock('../../services/task');
vi.mock('../../services/escalation-strategy', () => ({ escalationStrategyRegistry: { current: null } }));
vi.mock('../../services/yaml-workflow/deployer', () => ({ getEngine: vi.fn() }));
vi.mock('../../lib/events/publish', () => ({ publishEscalationEvent: vi.fn() }));
vi.mock('../../workers', () => ({
  createClient: () => ({ workflow: { getHandle: vi.fn(), start: vi.fn() } }),
}));

import * as escalationService from '../../services/escalation';
import * as userService from '../../services/user';
import { claimForAssignee } from '../../api/escalations/claim';
import { bindEscalations } from '../../api/escalations/bind';
import { claimByMetadata } from '../../api/escalations/metadata';
import { accumulateItem, accumulateItemBySignalKey, accumulateItemByMetadata } from '../../api/escalations/accumulate';
import {
  resolveBatchItem, resolveBatchItemBySignalKey, resolveBatchItemByMetadata,
} from '../../api/escalations/resolve-batch';
import { PLATFORM_METADATA_KEYS } from '../../api/escalations/stored-invocation';

const AUTH = { userId: 'user-uuid' };
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FACET = { key: 'orderId', value: 'order-1' };
const SIGNAL_KEY = 'bin-1';
const ITEM = { itemKey: 'unit-1' };
const PAYLOAD = { resolverPayload: { ok: true } };

const SIGNAL_TARGETS: Array<[string, Record<string, any>]> = [
  [PLATFORM_METADATA_KEYS.SIGNAL_ID, { [PLATFORM_METADATA_KEYS.SIGNAL_ID]: 'sig-1' }],
  [PLATFORM_METADATA_KEYS.SIGNAL_ROUTING, { [PLATFORM_METADATA_KEYS.SIGNAL_ROUTING]: { signalId: 'sig-1' } }],
];

const PATCHES: Array<[string, (metadata: Record<string, any>) => Promise<{ status: number; error?: string }>]> = [
  ['claimForAssignee', (metadata) => claimForAssignee({ id: ID, metadata }, AUTH)],
  ['bindEscalations', (metadata) => bindEscalations({ need: { id: ID, metadata }, offer: { signalKey: SIGNAL_KEY, payload: {} }, assignee: 'machine-1' }, AUTH)],
  ['claimByMetadata', (metadata) => claimByMetadata({ ...FACET, metadata }, AUTH)],
  ['accumulateItem', (metadata) => accumulateItem({ id: ID, ...ITEM, metadata }, AUTH)],
  ['accumulateItemBySignalKey', (metadata) => accumulateItemBySignalKey({ signalKey: SIGNAL_KEY, ...ITEM, metadata }, AUTH)],
  ['accumulateItemByMetadata', (metadata) => accumulateItemByMetadata({ ...FACET, ...ITEM, metadata }, AUTH)],
  ['resolveBatchItem', (metadata) => resolveBatchItem({ id: ID, ...ITEM, ...PAYLOAD, metadata }, AUTH)],
  ['resolveBatchItemBySignalKey', (metadata) => resolveBatchItemBySignalKey({ signalKey: SIGNAL_KEY, ...ITEM, ...PAYLOAD, metadata }, AUTH)],
  ['resolveBatchItemByMetadata', (metadata) => resolveBatchItemByMetadata({ ...FACET, ...ITEM, ...PAYLOAD, metadata }, AUTH)],
];

function expectNoServiceCall(): void {
  for (const service of [escalationService, userService]) {
    for (const fn of Object.values(service)) {
      if (vi.isMockFunction(fn)) expect(fn).not.toHaveBeenCalled();
    }
  }
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe.each(PATCHES)('%s', (_name, patch) => {
  it.each(SIGNAL_TARGETS)('refuses a metadata patch that sets %s, before any read or write', async (key, metadata) => {
    const result = await patch({ note: 'kept', ...metadata });
    expect(result.status).toBe(400);
    expect(result.error).toContain(`metadata.${key}`);
    expectNoServiceCall();
  });
});
