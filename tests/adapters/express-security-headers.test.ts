import { describe, it, expect, afterEach, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import path from 'path';

import { LTExpressAdapter } from '../../adapters/express';
import { createApp } from '../../lib/http';
import { buildContentSecurityPolicy } from '../../lib/security-headers';
import { config } from '../../modules/config';

// Security headers are off until a deployment opts in, through the adapter
// or LT_SECURITY_HEADERS. A host's own policy is kept alongside.
let server: Server | null = null;
let dist: string;
const env = { ...config };

beforeAll(() => {
  dist = mkdtempSync(path.join(tmpdir(), 'lt-dashboard-'));
  writeFileSync(path.join(dist, 'index.html'), '<html><head></head><body></body></html>');
  vi.spyOn(LTExpressAdapter.prototype as any, 'resolveDashboardDist').mockReturnValue(dist);
});

afterAll(() => {
  vi.restoreAllMocks();
  rmSync(dist, { recursive: true, force: true });
});

afterEach(async () => {
  Object.assign(config, env);
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
});

async function listen(adapter: LTExpressAdapter, hostPolicy?: string): Promise<string> {
  const host = createApp();
  if (hostPolicy) host.use((_req, res, next) => { res.setHeader('Content-Security-Policy', hostPolicy); next(); });
  host.use(adapter.getRouter());
  server = host.listen(0);
  await new Promise<void>((resolve) => server!.once('listening', () => resolve()));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

describe('security headers', () => {
  it('sets none by default', async () => {
    const res = await fetch(`${await listen(new LTExpressAdapter())}/escalations`);
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(res.headers.get('referrer-policy')).toBeNull();
    expect(res.headers.get('x-powered-by')).toBe('Express');
  });

  it('sets the policy on pages, the API and health once opted in', async () => {
    const adapter = new LTExpressAdapter();
    adapter.setSecurityHeaders({ contentSecurityPolicy: { directives: { 'frame-src': ['https://forms.example.com'] } } });
    const base = await listen(adapter);
    const expected = buildContentSecurityPolicy({ directives: { 'frame-src': ['https://forms.example.com'] } });
    for (const route of ['/escalations', '/health', '/api/files/report.html']) {
      const res = await fetch(`${base}${route}`);
      expect({ route, csp: res.headers.get('content-security-policy') }).toEqual({ route, csp: expected });
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-powered-by')).toBeNull();
    }
  });

  it('reads LT_SECURITY_HEADERS when the adapter is built', async () => {
    Object.assign(config, { LT_SECURITY_HEADERS: 'report-only', LT_CSP_DIRECTIVES: 'img-src https://cdn.example.com' });
    const res = await fetch(`${await listen(new LTExpressAdapter())}/escalations`);
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(res.headers.get('content-security-policy-report-only')).toContain('img-src \'self\' data: blob: https://cdn.example.com');
  });

  it('throws on an unknown LT_SECURITY_HEADERS value', () => {
    Object.assign(config, { LT_SECURITY_HEADERS: 'strict' });
    expect(() => new LTExpressAdapter()).toThrow(/LT_SECURITY_HEADERS/);
  });

  it("keeps a host's policy and the consent page's frame refusal", async () => {
    const adapter = new LTExpressAdapter();
    adapter.setSecurityHeaders({});
    const res = await fetch(`${await listen(adapter, "default-src 'self'")}/oauth/consent`);
    const csp = res.headers.get('content-security-policy')!;
    expect(csp.startsWith("default-src 'self', ")).toBe(true);
    expect(csp.endsWith(", frame-ancestors 'none'")).toBe(true);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });

  it('setSecurityHeaders(null) turns an env policy off', async () => {
    Object.assign(config, { LT_SECURITY_HEADERS: 'enforce' });
    const adapter = new LTExpressAdapter();
    adapter.setSecurityHeaders(null);
    const res = await fetch(`${await listen(adapter)}/escalations`);
    expect(res.headers.get('content-security-policy')).toBeNull();
  });
});
