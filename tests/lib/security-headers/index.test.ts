import { describe, it, expect, vi } from 'vitest';

import {
  SECURITY_HEADER_MODES,
  buildContentSecurityPolicy,
  createSecurityHeadersMiddleware,
  resolveSecurityHeadersPolicy,
} from '../../../lib/security-headers';

const ENV = { mode: SECURITY_HEADER_MODES.OFF, directives: '', reportUri: '', hsts: '' };

function runMiddleware(middleware: ReturnType<typeof createSecurityHeadersMiddleware>, preset: Record<string, string> = {}) {
  const headers = new Map<string, string[]>(Object.entries(preset).map(([k, v]) => [k.toLowerCase(), [v]]));
  const res = {
    getHeader: (name: string) => headers.get(name.toLowerCase())?.join(', '),
    setHeader: (name: string, value: string) => headers.set(name.toLowerCase(), [value]),
    append: (name: string, value: string) => headers.set(name.toLowerCase(), [...(headers.get(name.toLowerCase()) ?? []), value]),
    removeHeader: (name: string) => headers.delete(name.toLowerCase()),
  };
  const next = vi.fn();
  middleware({} as any, res as any, next);
  expect(next).toHaveBeenCalledOnce();
  return headers;
}

describe('resolveSecurityHeadersPolicy', () => {
  it('returns null when off', () => {
    expect(resolveSecurityHeadersPolicy(ENV)).toBeNull();
  });

  it('builds an enforced policy with added sources, report URI and HSTS', () => {
    const policy = resolveSecurityHeadersPolicy({
      mode: 'enforce', directives: 'frame-src https://forms.example.com', reportUri: 'https://r.example.com', hsts: 'max-age=600',
    });
    expect(policy).toEqual({
      contentSecurityPolicy: { reportOnly: false, directives: { 'frame-src': ['https://forms.example.com'] }, reportUri: 'https://r.example.com' },
      strictTransportSecurity: 'max-age=600',
    });
  });

  it('marks report-only', () => {
    const policy = resolveSecurityHeadersPolicy({ ...ENV, mode: 'report-only' });
    expect(policy?.contentSecurityPolicy).toMatchObject({ reportOnly: true });
  });

  it('throws on an unknown mode, naming the env var', () => {
    expect(() => resolveSecurityHeadersPolicy({ ...ENV, mode: 'on' })).toThrow(/LT_SECURITY_HEADERS/);
  });
});

describe('createSecurityHeadersMiddleware', () => {
  it('sets CSP, Referrer-Policy and nosniff, and drops X-Powered-By', () => {
    const headers = runMiddleware(createSecurityHeadersMiddleware({}), { 'X-Powered-By': 'Express' });
    expect(headers.get('content-security-policy')).toEqual([buildContentSecurityPolicy()]);
    expect(headers.get('referrer-policy')).toEqual(['strict-origin-when-cross-origin']);
    expect(headers.get('x-content-type-options')).toEqual(['nosniff']);
    expect(headers.has('x-powered-by')).toBe(false);
    expect(headers.has('strict-transport-security')).toBe(false);
  });

  it('sends report-only under its own header', () => {
    const headers = runMiddleware(createSecurityHeadersMiddleware({ contentSecurityPolicy: { reportOnly: true } }));
    expect(headers.has('content-security-policy')).toBe(false);
    expect(headers.get('content-security-policy-report-only')).toHaveLength(1);
  });

  it("appends to a host's CSP and keeps the host's other headers", () => {
    const headers = runMiddleware(
      createSecurityHeadersMiddleware({ strictTransportSecurity: 'max-age=600' }),
      { 'Content-Security-Policy': "default-src 'none'", 'Referrer-Policy': 'no-referrer', 'Strict-Transport-Security': 'max-age=1' },
    );
    expect(headers.get('content-security-policy')).toEqual(["default-src 'none'", buildContentSecurityPolicy()]);
    expect(headers.get('referrer-policy')).toEqual(['no-referrer']);
    expect(headers.get('strict-transport-security')).toEqual(['max-age=1']);
  });

  it('turns off CSP and Referrer-Policy when set to false', () => {
    const headers = runMiddleware(createSecurityHeadersMiddleware({ contentSecurityPolicy: false, referrerPolicy: false }));
    expect(headers.has('content-security-policy')).toBe(false);
    expect(headers.has('referrer-policy')).toBe(false);
    expect(headers.get('x-content-type-options')).toEqual(['nosniff']);
  });

  it('throws on a header value with a line break', () => {
    expect(() => createSecurityHeadersMiddleware({ strictTransportSecurity: 'max-age=1\r\nX-Evil: 1' })).toThrow(/single-line/);
    expect(() => createSecurityHeadersMiddleware({ referrerPolicy: '' })).toThrow(/single-line/);
  });
});
