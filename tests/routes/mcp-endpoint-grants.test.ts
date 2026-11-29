import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';

// Tools that need a consent grant at /mcp, through the real route and MCP transport.

const mocks = vi.hoisted(() => ({
  getLiveGrant: vi.fn(),
  getRetentionOverview: vi.fn(async () => ({ status: 200, data: { appId: 'durable' } })),
  isSuperAdmin: vi.fn(async () => false),
  hasRole: vi.fn(async () => false),
}));
vi.mock('../../services/auth/oauth-server/store', async (io) => ({
  ...(await io<typeof import('../../services/auth/oauth-server/store')>()),
  getLiveGrant: mocks.getLiveGrant,
}));
vi.mock('../../services/domain', () => ({ getDomainIndex: vi.fn(async () => null), getDomainDictionary: vi.fn(async () => null) }));
vi.mock('../../services/user', async (io) => ({ ...(await io<typeof import('../../services/user')>()), isSuperAdmin: mocks.isSuperAdmin }));
vi.mock('../../services/user/roles', async (io) => ({ ...(await io<typeof import('../../services/user/roles')>()), hasRole: mocks.hasRole }));
vi.mock('../../api/retention', async (io) => ({ ...(await io<typeof import('../../api/retention')>()), getRetentionOverview: mocks.getRetentionOverview }));

import mcpRouter from '../../routes/mcp-endpoint';
import { config } from '../../modules/config';
import { signToken } from '../../modules/auth';
import { setOAuthServerConfig, clearOAuthServerConfig } from '../../modules/oauth-server';
import { signAccessToken } from '../../services/auth/oauth-server';
import { createApp, jsonBody } from '../../lib/http';
import type { LTGrantPolicy, LTGrantSnapshot } from '../../types';

const USER = '00000000-0000-4000-8000-0000000000d1';
const RETENTION_TOOLS = [
  'get_retention_overview', 'review_retention', 'start_retention_session',
  'get_retention_session', 'list_retention_sessions', 'control_retention_session',
];
const READ_SAFE_RETENTION = ['get_retention_overview', 'review_retention', 'get_retention_session', 'list_retention_sessions'];

let server: Server;
let url: string;
let issuer: string;
let savedSecret: string;
const grants = new Map<string, LTGrantSnapshot>();

/** An access token for a live grant with this policy and these memberships. */
function tokenFor(policy: LTGrantPolicy, roles: LTGrantSnapshot['roles']): string {
  const grantId = `00000000-0000-4000-8000-${String(grants.size + 1).padStart(12, '0')}`;
  const snapshot: LTGrantSnapshot = {
    grant_id: grantId, user_id: USER, client_id: 'ltc_g', policy, roles,
    scope: policy.preset === 'read_only' ? 'mcp:read' : 'mcp:full',
  };
  grants.set(grantId, snapshot);
  return signAccessToken(snapshot, { issuer, audience: `${issuer}/mcp` }).token;
}

const ENGINEER: LTGrantSnapshot['roles'] = [{ role: 'engineer', type: 'member', read_scope: 'all', write_scope: 'all' }];
const MEMBER: LTGrantSnapshot['roles'] = [{ role: 'reviewer', type: 'member', read_scope: 'all', write_scope: 'all' }];

async function rpc(token: string, method: string, params: unknown) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await res.text();
  const data = text.split('\n').find((line) => line.startsWith('data: '));
  return JSON.parse(data ? data.slice(6) : text);
}

const retentionTools = async (token: string) =>
  ((await rpc(token, 'tools/list', {})).result.tools as { name: string }[])
    .map((t) => t.name).filter((name) => RETENTION_TOOLS.includes(name)).sort();

beforeAll(async () => {
  mocks.getLiveGrant.mockImplementation(async (gid: string) => grants.get(gid) ?? null);
  savedSecret = config.JWT_SECRET;
  (config as any).JWT_SECRET = 'mcp-grants-route-secret';
  const app = createApp();
  app.use(jsonBody());
  app.use('/mcp', mcpRouter);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  url = `${issuer}/mcp`;
  setOAuthServerConfig({ issuer });
});

afterAll(async () => {
  clearOAuthServerConfig();
  (config as any).JWT_SECRET = savedSecret;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('/mcp tools that need a consent grant', () => {
  it('a builder whose client holds the retention grant sees every retention tool', async () => {
    expect(await retentionTools(tokenFor({ preset: 'just_me', grants: ['retention'] }, ENGINEER))).toEqual([...RETENTION_TOOLS].sort());
  });

  it('without the grant, even a builder acting as themselves sees none', async () => {
    expect(await retentionTools(tokenFor({ preset: 'just_me' }, ENGINEER))).toEqual([]);
  });

  it('read-only with the grant sees only the read-safe retention tools', async () => {
    expect(await retentionTools(tokenFor({ preset: 'read_only', grants: ['retention'] }, ENGINEER))).toEqual([...READ_SAFE_RETENTION].sort());
  });

  it('the grant without builder access shows nothing', async () => {
    expect(await retentionTools(tokenFor({ preset: 'just_me', grants: ['retention'] }, MEMBER))).toEqual([]);
  });

  it('a dashboard credential never sees them, superadmin included', async () => {
    mocks.isSuperAdmin.mockResolvedValueOnce(true);
    expect(await retentionTools(signToken({ userId: USER, role: 'superadmin' }))).toEqual([]);
  });

  it('a granted call reaches the retention API; an ungranted one answers as an unknown tool', async () => {
    const granted = await rpc(tokenFor({ preset: 'just_me', grants: ['retention'] }, ENGINEER), 'tools/call', {
      name: 'get_retention_overview', arguments: { app_id: 'durable' },
    });
    expect(JSON.parse(granted.result.content[0].text)).toEqual({ appId: 'durable' });
    expect(mocks.getRetentionOverview).toHaveBeenCalledWith('durable');

    const refused = await rpc(tokenFor({ preset: 'just_me' }, ENGINEER), 'tools/call', { name: 'start_retention_session', arguments: {} });
    expect(refused.result.content[0].text).toBe('MCP error -32602: Tool start_retention_session not found');
  });
});
