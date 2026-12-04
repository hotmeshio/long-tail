import { describe, it, expect, afterEach, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import path from 'path';

import { CREDENTIAL_REFRESH_MODES, buildDashboardConfigScript, resolveCredentialRefreshMode } from '../../adapters/dashboard-config';
import { LTExpressAdapter } from '../../adapters/express';
import { createApp } from '../../lib/http';
import { config } from '../../modules/config';

describe('buildDashboardConfigScript', () => {
  it('emits only the base path by default', () => {
    expect(buildDashboardConfigScript('/admin/lt', CREDENTIAL_REFRESH_MODES.STORED)).toBe('window.__LT_BASE__="/admin/lt";');
    expect(buildDashboardConfigScript('', CREDENTIAL_REFRESH_MODES.STORED)).toBe('window.__LT_BASE__="";');
  });

  it('adds the credential refresh setting when off', () => {
    expect(buildDashboardConfigScript('', CREDENTIAL_REFRESH_MODES.OFF))
      .toBe('window.__LT_BASE__="";window.__LT_CREDENTIAL_REFRESH__="off";');
  });

  it('encodes the base path as a string literal', () => {
    expect(buildDashboardConfigScript('/a";alert(1);"', CREDENTIAL_REFRESH_MODES.STORED)).toBe('window.__LT_BASE__="/a\\";alert(1);\\"";');
  });
});

describe('resolveCredentialRefreshMode', () => {
  it('accepts stored and off', () => {
    expect(resolveCredentialRefreshMode('stored')).toBe('stored');
    expect(resolveCredentialRefreshMode('off')).toBe('off');
  });

  it('throws on an unknown value, naming the env var', () => {
    expect(() => resolveCredentialRefreshMode('never')).toThrow(/LT_DASHBOARD_CREDENTIAL_REFRESH/);
  });
});

describe('/config.js', () => {
  let server: Server | null = null;
  let dist: string;
  const original = config.LT_DASHBOARD_CREDENTIAL_REFRESH;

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
    config.LT_DASHBOARD_CREDENTIAL_REFRESH = original;
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  });

  async function fetchConfig(): Promise<string> {
    const host = createApp();
    host.use(new LTExpressAdapter().getRouter());
    server = host.listen(0);
    await new Promise<void>((resolve) => server!.once('listening', () => resolve()));
    return (await fetch(`http://127.0.0.1:${(server!.address() as AddressInfo).port}/config.js`)).text();
  }

  it('serves the base path alone by default', async () => {
    expect(await fetchConfig()).toBe('window.__LT_BASE__="";');
  });

  it('tells the dashboard not to store credentials when off', async () => {
    config.LT_DASHBOARD_CREDENTIAL_REFRESH = 'off';
    expect(await fetchConfig()).toContain('window.__LT_CREDENTIAL_REFRESH__="off";');
  });

  it('refuses to build an adapter with an unknown value', () => {
    config.LT_DASHBOARD_CREDENTIAL_REFRESH = 'sometimes';
    expect(() => new LTExpressAdapter()).toThrow(/LT_DASHBOARD_CREDENTIAL_REFRESH/);
  });
});
