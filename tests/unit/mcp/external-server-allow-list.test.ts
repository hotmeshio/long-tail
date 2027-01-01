import { describe, it, expect, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

vi.mock('../../../services/domain', () => ({
  getDomainIndex: vi.fn(async () => null),
  getDomainDictionary: vi.fn(async () => null),
}));

import { createUnifiedMcpServer, listShippedToolNames } from '../../../services/mcp/external-server';
import { ALL_CAPABILITIES, MEMBER_CAPABILITIES, accessFor } from '../../helpers/capability-sets';
import type { CapabilitySet } from '../../../types';
import PINNED_TOOL_NAMES from '../../fixtures/mcp-tool-names.json';

async function toolNames(capabilities: CapabilitySet, scopes?: string[]): Promise<string[]> {
  const server = await createUnifiedMcpServer(accessFor(capabilities), undefined, scopes);
  return Object.keys((server as any)._registeredTools).sort();
}

describe('/mcp per-key tool allow-list', () => {
  it('a key with no allow entries sees what it saw before', async () => {
    expect(await toolNames(MEMBER_CAPABILITIES, ['mcp:full'])).toEqual(await toolNames(MEMBER_CAPABILITIES));
    expect(await toolNames(MEMBER_CAPABILITIES, ['mcp:tool:call'])).toEqual(await toolNames(MEMBER_CAPABILITIES));
  });

  it('a key with allow entries sees only those tools, by their /mcp name', async () => {
    const scopes = ['mcp:allow:find_escalations', 'mcp:allow:admin_resolve_escalation'];
    expect(await toolNames(MEMBER_CAPABILITIES, scopes)).toEqual(['admin_resolve_escalation', 'find_escalations']);
  });

  it('an allow entry never widens the gates or read scope', async () => {
    expect(await toolNames(MEMBER_CAPABILITIES, ['mcp:allow:create_user'])).toEqual([]);
    expect(await toolNames(ALL_CAPABILITIES, ['mcp:read', 'mcp:allow:admin_resolve_escalation'])).toEqual([]);
  });

  it('a tool outside the allow-list cannot be called', async () => {
    const server = await createUnifiedMcpServer(accessFor(MEMBER_CAPABILITIES), undefined, ['mcp:allow:find_escalations']);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'allow-test', version: '1.0.0' });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({ name: 'get_escalation', arguments: { id: 'x' } })
        .catch((err: Error) => ({ isError: true, err }));
      expect((result as any).isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('pins every /mcp tool name, so a new tool cannot rename or shadow another', async () => {
    const names = [...(await listShippedToolNames({ hideAiWhenUnavailable: false }))].sort();
    expect(names).toEqual(PINNED_TOOL_NAMES);
    expect(new Set(names).size).toBe(names.length);
  });
});
