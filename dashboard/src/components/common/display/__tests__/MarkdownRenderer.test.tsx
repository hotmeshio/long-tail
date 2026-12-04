import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { MarkdownRenderer, renderMarkdownToHtml } from '../MarkdownRenderer';
import { buildHelpMarkdown } from '../../../../lib/x-lt-help';

const IMG_PAYLOAD = '<img src=x onerror=alert(1)>';
const SCRIPT_PAYLOAD = '<script>alert(1)</script>';

function renderMd(content: string) {
  return render(<MarkdownRenderer content={content} />).container;
}

function expectInert(container: HTMLElement) {
  expect(container.querySelector('img, script, iframe, svg, style')).toBeNull();
  for (const el of Array.from(container.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      expect(attr.name.startsWith('on')).toBe(false);
    }
  }
}

describe('MarkdownRenderer escaping', () => {
  it('renders submitted HTML as text in paragraphs', () => {
    const container = renderMd(`Notes: ${IMG_PAYLOAD} ${SCRIPT_PAYLOAD}`);
    expectInert(container);
    expect(container.textContent).toContain(IMG_PAYLOAD);
    expect(container.textContent).toContain(SCRIPT_PAYLOAD);
  });

  it('renders HTML as text inside headings, lists, emphasis and tables', () => {
    const md = [
      `## Title ${IMG_PAYLOAD}`,
      '',
      `- item ${IMG_PAYLOAD}`,
      `**bold ${SCRIPT_PAYLOAD}**`,
      '',
      '| a | b |',
      '|---|---|',
      `| ${IMG_PAYLOAD} | ok |`,
    ].join('\n');
    const container = renderMd(md);
    expectInert(container);
    expect(container.querySelector('h2')?.textContent).toContain(IMG_PAYLOAD);
    expect(container.querySelector('td')?.textContent).toBe(IMG_PAYLOAD);
  });

  it('renders HTML in a code fence once, as written', () => {
    const container = renderMd('```html\n<button onclick="go()">Go & stop</button>\n```');
    expectInert(container);
    expect(container.querySelector('pre code')?.textContent).toBe('<button onclick="go()">Go & stop</button>\n');
  });

  it('drops the target of a script link and keeps its text', () => {
    const container = renderMd('[click me](javascript:alert(1)) and [tab](java\tscript:alert(1))');
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('click me');
  });

  it('cannot break out of a link attribute', () => {
    const container = renderMd('[x](https://a.example" onmouseover="alert(1))');
    expectInert(container);
    const a = container.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://a.example" onmouseover="alert(1');
  });

  it('renders an x-lt-help token that resolves to HTML as text', () => {
    const schema = { 'x-lt-help': '### Customer\n\nName: **{{payload.name}}**' };
    const help = buildHelpMarkdown(schema, { payload: { name: IMG_PAYLOAD } })!;
    const container = renderMd(help);
    expectInert(container);
    expect(container.querySelector('strong')?.textContent).toBe(IMG_PAYLOAD);
  });

  it('keeps an encoded scheme as relative text', () => {
    const a = renderMd('[x](javascript&colon;alert(1))').querySelector('a')!;
    expect(a.getAttribute('href')).toBe('javascript&colon;alert(1');
  });
});

describe('MarkdownRenderer formatting', () => {
  it('renders web, anchor and doc links', () => {
    const container = renderMd('[site](https://example.com/?a=1&b=2) [jump](#setup) [guide](hitl/iframe.md#stage-urls)');
    const [site, jump, guide] = Array.from(container.querySelectorAll('a'));
    expect(site.getAttribute('href')).toBe('https://example.com/?a=1&b=2');
    expect(jump.getAttribute('data-anchor')).toBe('setup');
    expect(guide.getAttribute('data-doc-link')).toBe('hitl/iframe.md#stage-urls');
  });

  it('keeps heading ids stable when the text has escaped characters', () => {
    const container = renderMd("## Claims & Locks\n\n### Don't wait");
    expect(container.querySelector('h2')?.id).toBe('claims-locks');
    expect(container.querySelector('h3')?.id).toBe('dont-wait');
    expect(container.querySelector('h2')?.textContent).toBe('Claims & Locks');
  });

  it('renders blockquotes as callouts', () => {
    const html = renderMarkdownToHtml('> Note: the claim expires.\n> Renew it first.');
    expect(html).toContain('border-l-2');
    expect(html).toContain('Note: the claim expires.');
  });

  it('renders lists, bold and inline code', () => {
    const container = renderMd('- one **two** `three`\n- four');
    expect(container.querySelectorAll('ul li')).toHaveLength(2);
    expect(container.querySelector('strong')?.textContent).toBe('two');
    expect(container.querySelector('code')?.textContent).toBe('three');
  });
});
