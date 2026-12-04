import { describe, it, expect } from 'vitest';

import { CSP_BASELINE, buildContentSecurityPolicy, parseCspDirectives } from '../../../lib/security-headers';

function directivesOf(policy: string): Record<string, string[]> {
  return Object.fromEntries(policy.split('; ').map((part) => {
    const [name, ...sources] = part.split(' ');
    return [name, sources];
  }));
}

describe('buildContentSecurityPolicy', () => {
  it('emits the baseline', () => {
    const directives = directivesOf(buildContentSecurityPolicy());
    expect(directives).toEqual(Object.fromEntries(Object.entries(CSP_BASELINE).map(([k, v]) => [k, [...v]])));
    expect(directives['script-src']).toEqual(["'self'"]);
    expect(directives['object-src']).toEqual(["'none'"]);
    expect(directives['frame-src']).toBeUndefined();
  });

  it('adds sources to a baseline directive without duplicates', () => {
    const directives = directivesOf(buildContentSecurityPolicy({
      directives: { 'img-src': ['https://cdn.example.com', "'self'"] },
    }));
    expect(directives['img-src']).toEqual(["'self'", 'data:', 'blob:', 'https://cdn.example.com']);
  });

  it('adds a directive the baseline leaves out', () => {
    const directives = directivesOf(buildContentSecurityPolicy({ directives: { 'frame-src': ['https://forms.example.com'] } }));
    expect(directives['frame-src']).toEqual(['https://forms.example.com']);
  });

  it("an added source replaces 'none'", () => {
    const directives = directivesOf(buildContentSecurityPolicy({ directives: { 'object-src': ["'self'"] } }));
    expect(directives['object-src']).toEqual(["'self'"]);
  });

  it('appends report-uri', () => {
    expect(buildContentSecurityPolicy({ reportUri: 'https://r.example.com/csp' })).toMatch(/; report-uri https:\/\/r\.example\.com\/csp$/);
  });

  it('throws on a source that could add a directive or header', () => {
    expect(() => buildContentSecurityPolicy({ directives: { 'img-src': ["'self'; script-src *"] } })).toThrow(/one token/);
    expect(() => buildContentSecurityPolicy({ directives: { 'img-src': ['a,b'] } })).toThrow(/one token/);
    expect(() => buildContentSecurityPolicy({ directives: { 'img-src': ['a\r\nX-Evil: 1'] } })).toThrow(/one token/);
    expect(() => buildContentSecurityPolicy({ reportUri: 'https://r.example.com; script-src *' })).toThrow(/reportUri/);
  });

  it('throws on a malformed directive name or an empty source list', () => {
    expect(() => buildContentSecurityPolicy({ directives: { 'Script Src': ['x'] } })).toThrow(/directive name/);
    expect(() => buildContentSecurityPolicy({ directives: { 'frame-src': [] } })).toThrow(/at least one source/);
  });
});

describe('parseCspDirectives', () => {
  it('parses directives separated by semicolons', () => {
    expect(parseCspDirectives('frame-src https://a.example; img-src https://b.example https://c.example;')).toEqual({
      'frame-src': ['https://a.example'],
      'img-src': ['https://b.example', 'https://c.example'],
    });
  });

  it('joins a directive named twice', () => {
    expect(parseCspDirectives('img-src a; img-src b')).toEqual({ 'img-src': ['a', 'b'] });
  });

  it('throws on a directive with no sources', () => {
    expect(() => parseCspDirectives('frame-src')).toThrow(/at least one source/);
  });
});
