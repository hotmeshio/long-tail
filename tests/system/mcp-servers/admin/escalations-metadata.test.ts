import { describe, it, expect, vi, beforeEach } from 'vitest';

// claim_escalation, resolve_escalation and resolve_by_signal_key carry an
// optional metadata patch to api/, the same field the HTTP routes take.

const mocks = vi.hoisted(() => ({
  claimEscalation: vi.fn(async () => ({ status: 200, data: {} })),
  resolveEscalation: vi.fn(async () => ({ status: 200, data: {} })),
  resolveBySignalKey: vi.fn(async () => ({ status: 200, data: {} })),
}));

vi.mock('../../../../services/iam', () => ({ ensureSystemBot: vi.fn(async () => 'system') }));
vi.mock('../../../../api/escalations', async (io) => ({
  ...(await io<typeof import('../../../../api/escalations')>()),
  ...mocks,
}));

import { registerEscalationTools } from '../../../../system/mcp-servers/admin/escalations';
import {
  claimEscalationSchema, resolveEscalationSchema, resolveBySignalKeySchema,
} from '../../../../system/mcp-servers/admin/schemas';

const CALLER = { authInfo: { userId: 'u1', role: 'member', scopes: ['mcp:full'] } };
const PATCH = { reading: 'agreed' };

function tool(name: string): (args: any, extra?: any) => Promise<any> {
  const handlers = new Map<string, any>();
  registerEscalationTools({ registerTool: (n: string, _d: unknown, h: any) => handlers.set(n, h) } as any);
  return handlers.get(name);
}

beforeEach(() => vi.clearAllMocks());

describe('MCP metadata patch on claim and resolve', () => {
  it('claim_escalation forwards metadata', async () => {
    await tool('claim_escalation')({ id: 'e1', duration_minutes: 30, metadata: PATCH }, CALLER);
    expect(mocks.claimEscalation.mock.calls[0][0]).toEqual({ id: 'e1', durationMinutes: 30, metadata: PATCH });
  });

  it('claim_escalation without metadata keeps the plain claim', async () => {
    await tool('claim_escalation')({ id: 'e1', duration_minutes: 30 }, CALLER);
    expect(mocks.claimEscalation.mock.calls[0][0]).toEqual({ id: 'e1', durationMinutes: 30, metadata: undefined });
  });

  it('resolve_escalation forwards metadata', async () => {
    await tool('resolve_escalation')({ id: 'e1', resolverPayload: { ok: true }, metadata: PATCH }, CALLER);
    expect(mocks.resolveEscalation.mock.calls[0][0]).toEqual({ id: 'e1', resolverPayload: { ok: true }, metadata: PATCH });
  });

  it('resolve_by_signal_key forwards metadata', async () => {
    await tool('resolve_by_signal_key')({ signalKey: 's', resolverPayload: {}, metadata: PATCH }, CALLER);
    expect(mocks.resolveBySignalKey.mock.calls[0][0]).toEqual({ signalKey: 's', resolverPayload: {}, metadata: PATCH });
  });

  it('each schema accepts metadata and leaves it optional', () => {
    for (const schema of [claimEscalationSchema, resolveEscalationSchema, resolveBySignalKeySchema]) {
      expect(Object.keys(schema.shape)).toContain('metadata');
      expect(schema.shape.metadata.isOptional()).toBe(true);
    }
  });
});
