import { describe, it, expect } from 'vitest';

import { escapeHtml, unescapeHtml } from '../escape-html';

describe('escapeHtml', () => {
  it('encodes each markup character', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });

  it('encodes an element as text', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('encodes an existing entity again, so it displays as written', () => {
    expect(escapeHtml('&lt;')).toBe('&amp;lt;');
  });

  it('returns plain text and the empty string unchanged', () => {
    expect(escapeHtml('Drop it in SF-A-2.')).toBe('Drop it in SF-A-2.');
    expect(escapeHtml('')).toBe('');
  });
});

describe('unescapeHtml', () => {
  it('reverses escapeHtml', () => {
    const text = `a & b <c> "d" 'e' &lt;`;
    expect(unescapeHtml(escapeHtml(text))).toBe(text);
  });

  it('leaves other entities as written', () => {
    expect(unescapeHtml('javascript&colon;x &#106;')).toBe('javascript&colon;x &#106;');
  });
});
