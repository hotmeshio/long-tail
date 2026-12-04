import { describe, it, expect } from 'vitest';

import {
  ACTIVE_CONTENT_TYPES,
  FILE_ACTIVE_CONTENT_MODES,
  buildFileResponseHeaders,
  resolveFileActiveContentMode,
} from '../../../lib/storage/file-response';

const { SANDBOX, ATTACHMENT, INLINE } = FILE_ACTIVE_CONTENT_MODES;

describe('buildFileResponseHeaders', () => {
  it('always sets type, nosniff and a private cache', () => {
    expect(buildFileResponseHeaders('a/b.png', SANDBOX)).toEqual({
      'Content-Type': 'image/png',
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it('sandboxes every active type', () => {
    for (const file of ['a.html', 'a.svg', 'a.xml', 'a.js', 'a.jsx', 'A.HTML']) {
      expect({ file, csp: buildFileResponseHeaders(file, SANDBOX)['Content-Security-Policy'] }).toEqual({ file, csp: 'sandbox allow-scripts' });
    }
  });

  it('leaves inert types alone in every mode', () => {
    for (const mode of [SANDBOX, ATTACHMENT, INLINE]) {
      for (const file of ['a.pdf', 'a.txt', 'a.csv', 'a.json', 'a.md', 'noext']) {
        const headers = buildFileResponseHeaders(file, mode);
        expect(headers['Content-Security-Policy']).toBeUndefined();
        expect(headers['Content-Disposition']).toBeUndefined();
      }
    }
  });

  it('downloads active types in attachment mode and serves them as is in inline mode', () => {
    expect(buildFileResponseHeaders('a.svg', ATTACHMENT)['Content-Disposition']).toBe('attachment');
    const inline = buildFileResponseHeaders('a.html', INLINE);
    expect(inline['Content-Security-Policy']).toBeUndefined();
    expect(inline['Content-Disposition']).toBeUndefined();
  });

  it('names the types it treats as active', () => {
    expect([...ACTIVE_CONTENT_TYPES].sort()).toEqual(['application/javascript', 'application/xml', 'image/svg+xml', 'text/html']);
  });
});

describe('resolveFileActiveContentMode', () => {
  it('accepts each mode', () => {
    for (const mode of [SANDBOX, ATTACHMENT, INLINE]) expect(resolveFileActiveContentMode(mode)).toBe(mode);
  });

  it('throws on an unknown mode, naming the env var', () => {
    expect(() => resolveFileActiveContentMode('download')).toThrow(/LT_FILE_ACTIVE_CONTENT/);
  });
});
