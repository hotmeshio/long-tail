import { describe, it, expect, vi, beforeEach } from 'vitest';

// Key creation checks `mcp:allow:<tool>` entries against the names /mcp lists.

const mocks = vi.hoisted(() => ({
  createBotKey: vi.fn(async () => ({ id: 'k1', rawKey: 'lt_bot_x' })),
  listShippedToolNames: vi.fn(async () => new Set(['find_escalations', 'admin_resolve_escalation'])),
}));

vi.mock('../../services/iam', () => ({ createBotKey: mocks.createBotKey }));
vi.mock('../../services/mcp/external-server', () => ({ listShippedToolNames: mocks.listShippedToolNames }));

import { createBotKey } from '../../api/bot-accounts';

beforeEach(() => vi.clearAllMocks());

describe('createBotKey mcp:allow scopes', () => {
  it('creates a key whose allow entries name known tools', async () => {
    const scopes = ['mcp:full', 'mcp:allow:find_escalations', 'mcp:allow:admin_resolve_escalation'];
    const result = await createBotKey({ id: 'b1', name: 'agent', scopes });
    expect(result.status).toBe(201);
    expect(mocks.createBotKey).toHaveBeenCalledWith('b1', 'agent', scopes, undefined);
  });

  it('refuses with 422 naming each unknown tool, and creates nothing', async () => {
    const result = await createBotKey({ id: 'b1', name: 'agent', scopes: ['mcp:allow:resolve_escalaton', 'mcp:allow:nope'] });
    expect(result.status).toBe(422);
    expect(result.error).toBe('Unknown tool(s) in mcp:allow scopes: resolve_escalaton, nope');
    expect(mocks.createBotKey).not.toHaveBeenCalled();
  });

  it('a key with no allow entries never loads the tool list', async () => {
    const result = await createBotKey({ id: 'b1', name: 'agent', scopes: ['mcp:read', 'mcp:tool:call'] });
    expect(result.status).toBe(201);
    expect(mocks.listShippedToolNames).not.toHaveBeenCalled();
  });
});
