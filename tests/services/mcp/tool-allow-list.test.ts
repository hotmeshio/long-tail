import { describe, it, expect } from 'vitest';

import { MCP_ALLOW_SCOPE_PREFIX, allowedToolsOf, unknownAllowedTools } from '../../../services/mcp/tool-allow-list';

describe('per-key tool allow-list', () => {
  it('scopes with no allow entries allow everything (null)', () => {
    expect(allowedToolsOf(undefined)).toBeNull();
    expect(allowedToolsOf([])).toBeNull();
    expect(allowedToolsOf(['mcp:full', 'mcp:tool:call', 'api:write'])).toBeNull();
  });

  it('collects the named tools', () => {
    expect(allowedToolsOf(['mcp:full', `${MCP_ALLOW_SCOPE_PREFIX}find_escalations`, 'mcp:allow:admin_resolve_escalation']))
      .toEqual(new Set(['find_escalations', 'admin_resolve_escalation']));
  });

  it('the delegation scope mcp:tool:call is not an allow entry', () => {
    expect(allowedToolsOf(['mcp:tool:call'])).toBeNull();
  });

  it('reports the allowed tools that are not known', () => {
    const known = new Set(['find_escalations', 'get_escalation']);
    expect(unknownAllowedTools(['mcp:allow:find_escalations', 'mcp:allow:nope', 'mcp:allow:'], known)).toEqual(['nope', '']);
    expect(unknownAllowedTools(['mcp:full'], known)).toEqual([]);
  });
});
