import { describe, it, expect } from 'vitest';

import { LINK_SCHEMES, WEB_SCHEMES, resolveSafeHref, resolveSafeUrl } from '../safe-url';

describe('resolveSafeUrl', () => {
  it('accepts allowed schemes in any case', () => {
    expect(resolveSafeUrl('https://example.com/a?b=1', LINK_SCHEMES)).toBe('https://example.com/a?b=1');
    expect(resolveSafeUrl('HTTP://example.com', LINK_SCHEMES)).toBe('HTTP://example.com');
    expect(resolveSafeUrl('mailto:ops@example.com', LINK_SCHEMES)).toBe('mailto:ops@example.com');
    expect(resolveSafeUrl('tel:+15551234567', LINK_SCHEMES)).toBe('tel:+15551234567');
  });

  it('accepts relative, protocol-relative and anchor values', () => {
    expect(resolveSafeUrl('/escalations/available', WEB_SCHEMES)).toBe('/escalations/available');
    expect(resolveSafeUrl('docs/guide.md', WEB_SCHEMES)).toBe('docs/guide.md');
    expect(resolveSafeUrl('//cdn.example.com/a', WEB_SCHEMES)).toBe('//cdn.example.com/a');
    expect(resolveSafeUrl('#section', WEB_SCHEMES)).toBe('#section');
  });

  it('rejects script-bearing and other schemes', () => {
    for (const url of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', 'file:///etc/passwd']) {
      expect(resolveSafeUrl(url, LINK_SCHEMES)).toBeNull();
    }
  });

  it('reads the scheme the way a browser does, ignoring control characters and spaces', () => {
    expect(resolveSafeUrl('java\tscript:alert(1)', LINK_SCHEMES)).toBeNull();
    expect(resolveSafeUrl('java\nscript:alert(1)', LINK_SCHEMES)).toBeNull();
    expect(resolveSafeUrl('  javascript:alert(1)', LINK_SCHEMES)).toBeNull();
    expect(resolveSafeUrl('\u0001javascript:alert(1)', LINK_SCHEMES)).toBeNull();
  });

  it('holds web navigation to http and https', () => {
    expect(resolveSafeUrl('mailto:ops@example.com', WEB_SCHEMES)).toBeNull();
    expect(resolveSafeUrl('https://example.com', WEB_SCHEMES)).toBe('https://example.com');
  });

  it('returns null for an empty value', () => {
    expect(resolveSafeUrl('   ', WEB_SCHEMES)).toBeNull();
  });
});

describe('resolveSafeHref', () => {
  it('re-escapes an allowed target for a quoted attribute', () => {
    expect(resolveSafeHref('https://example.com/?a=1&amp;b=2')).toBe('https://example.com/?a=1&amp;b=2');
    expect(resolveSafeHref('https://a&quot; onmouseover=&quot;x')).toBe('https://a&quot; onmouseover=&quot;x');
  });

  it('rejects an escaped script target', () => {
    expect(resolveSafeHref('javascript:alert(&#39;x&#39;)')).toBeNull();
  });

  it('keeps an encoded colon as relative text', () => {
    expect(resolveSafeHref('javascript&amp;colon;alert(1)')).toBe('javascript&amp;colon;alert(1)');
  });
});
