/**
 * Per-key tool allow-list. A credential whose scopes name `mcp:allow:<tool>`
 * entries reaches only those tools at /mcp, after every other gate. A
 * credential with no such entries is unaffected.
 */

export const MCP_ALLOW_SCOPE_PREFIX = 'mcp:allow:';

/** The tool names the scopes allow, or null when they name none. */
export function allowedToolsOf(scopes: readonly string[] | undefined): Set<string> | null {
  const tools = (scopes ?? [])
    .filter((s) => typeof s === 'string' && s.startsWith(MCP_ALLOW_SCOPE_PREFIX))
    .map((s) => s.slice(MCP_ALLOW_SCOPE_PREFIX.length));
  return tools.length ? new Set(tools) : null;
}

/** The allowed tool names that are not in `known`, in scope order. */
export function unknownAllowedTools(scopes: readonly string[] | undefined, known: ReadonlySet<string>): string[] {
  const allowed = allowedToolsOf(scopes);
  return allowed ? [...allowed].filter((tool) => !known.has(tool)) : [];
}
