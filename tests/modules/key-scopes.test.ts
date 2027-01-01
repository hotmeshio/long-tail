import { describe, it, expect, vi, beforeEach } from 'vitest';

const warn = vi.hoisted(() => vi.fn());
vi.mock('../../lib/logger', () => ({ loggerRegistry: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { createKeyScopeGuard, lacksWriteScope, resolveKeyScopeMode } from '../../modules/key-scopes';

const READ_KEY = { userId: 'bot-1', principalType: 'bot', scopes: ['mcp:read'] };

function request(method: string, path: string, auth: Record<string, unknown> | undefined): any {
  return { method, path, originalUrl: `/api${path}`, auth };
}

function run(mode: string, req: any): { next: boolean; status?: number; body?: unknown } {
  const out: { next: boolean; status?: number; body?: unknown } = { next: false };
  const res: any = { status: (s: number) => { out.status = s; return res; }, json: (b: unknown) => { out.body = b; return res; } };
  createKeyScopeGuard(mode)(req, res, () => { out.next = true; });
  return out;
}

beforeEach(() => warn.mockReset());

describe('bot key scopes on /api', () => {
  it('a read-scoped bot key may read and call read-style POSTs', () => {
    expect(lacksWriteScope(request('GET', '/escalations', READ_KEY))).toBe(false);
    expect(lacksWriteScope(request('POST', '/escalations/search-by-facets', READ_KEY))).toBe(false);
    expect(lacksWriteScope(request('POST', '/escalations/aggregate-by-facets/', READ_KEY))).toBe(false);
  });

  it('a read-scoped bot key writing lacks the scope', () => {
    expect(lacksWriteScope(request('POST', '/escalations/e1/resolve', READ_KEY))).toBe(true);
    expect(lacksWriteScope(request('PATCH', '/escalations/priority', READ_KEY))).toBe(true);
    expect(lacksWriteScope(request('DELETE', '/roles/x', READ_KEY))).toBe(true);
  });

  it('api:write, a key with no scopes, a person and an OAuth token are unaffected', () => {
    expect(lacksWriteScope(request('POST', '/x', { ...READ_KEY, scopes: ['mcp:read', 'api:write'] }))).toBe(false);
    expect(lacksWriteScope(request('POST', '/x', { ...READ_KEY, scopes: [] }))).toBe(false);
    expect(lacksWriteScope(request('POST', '/x', { userId: 'u1', scopes: ['mcp:read'] }))).toBe(false);
    expect(lacksWriteScope(request('POST', '/x', { userId: 'u1', principalType: 'oauth', scopes: ['mcp:read'] }))).toBe(false);
    expect(lacksWriteScope(request('POST', '/x', undefined))).toBe(false);
  });

  it('off passes everything through', () => {
    expect(run('off', request('POST', '/escalations/e1/resolve', READ_KEY))).toEqual({ next: true });
  });

  it('report-only passes and logs', () => {
    expect(run('report-only', request('POST', '/escalations/e1/resolve', READ_KEY))).toEqual({ next: true });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('POST /api/escalations/e1/resolve by bot-1'));
  });

  it('enforce answers 403 naming the scope', () => {
    expect(run('enforce', request('POST', '/escalations/e1/resolve', READ_KEY)))
      .toEqual({ next: false, status: 403, body: { error: 'This API key lacks the api:write scope' } });
    expect(run('enforce', request('GET', '/escalations', READ_KEY))).toEqual({ next: true });
  });

  it('an unknown mode throws naming the setting', () => {
    expect(() => resolveKeyScopeMode('strict')).toThrow(/LT_KEY_SCOPE_ENFORCEMENT/);
    expect(() => createKeyScopeGuard('on')).toThrow(/LT_KEY_SCOPE_ENFORCEMENT/);
  });
});
