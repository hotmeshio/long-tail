import type { CapabilityGate } from '../../../types/capability';
import type { LTGrantPreset, LTMcpGrant } from '../../../types/oauth-server';

export const MCP_SCOPES = {
  READ: 'mcp:read',
  FULL: 'mcp:full',
} as const;

/** The coarse scope a grant preset is reported as. */
export const PRESET_SCOPE: Record<LTGrantPreset, string> = {
  read_only: MCP_SCOPES.READ,
  just_me: MCP_SCOPES.FULL,
};

/** Abilities a person grants a client one by one at consent. */
export const MCP_GRANTS = {
  RETENTION: 'retention',
} as const satisfies Record<string, LTMcpGrant>;

export const MCP_GRANT_LIST: readonly LTMcpGrant[] = Object.values(MCP_GRANTS);

/** The capability a person needs to grant each ability. */
export const MCP_GRANT_GATE: Record<LTMcpGrant, CapabilityGate> = {
  retention: 'builder',
};

/** JOSE `typ` for access tokens (RFC 9068). */
export const ACCESS_TOKEN_TYPE = 'at+jwt';

/** `principalType` of a request authenticated by an OAuth access token. */
export const OAUTH_PRINCIPAL_TYPE = 'oauth';
