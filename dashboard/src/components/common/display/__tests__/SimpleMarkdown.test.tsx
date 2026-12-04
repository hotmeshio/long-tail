import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { SimpleMarkdown } from '../SimpleMarkdown';

const IMG_PAYLOAD = '<img src=x onerror=alert(1)>';

describe('SimpleMarkdown', () => {
  it('sets its own small size and secondary tone by default and when compact', () => {
    const { container: normal } = render(<SimpleMarkdown content="Hello **there**" />);
    expect(normal.querySelector('p')?.className).toContain('text-sm');
    expect(normal.querySelector('p')?.className).toContain('text-text-secondary');
    const { container: compact } = render(<SimpleMarkdown content="Hello" compact />);
    expect(compact.querySelector('p')?.className).toContain('text-xs');
  });

  it('inherit takes the surrounding size and tone, for large display copy', () => {
    const { container } = render(<div className="text-4xl"><SimpleMarkdown content="Drop it in **SF-A-2**." inherit /></div>);
    const p = container.querySelector('p')!;
    expect(p.className).not.toMatch(/text-(xs|sm)|text-text-secondary/);
    expect(p.innerHTML).toBe('Drop it in <strong>SF-A-2</strong>.');
  });
});

describe('SimpleMarkdown escaping', () => {
  it('renders submitted HTML as text in paragraphs, headers, lists and tables', () => {
    const md = [`Bin ${IMG_PAYLOAD}`, `## Head ${IMG_PAYLOAD}`, `- item ${IMG_PAYLOAD}`, '| a |', '|---|', `| ${IMG_PAYLOAD} |`].join('\n');
    const { container } = render(<SimpleMarkdown content={md} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('td')?.textContent).toBe(IMG_PAYLOAD);
    expect(container.querySelector('p')?.textContent).toBe(`Bin ${IMG_PAYLOAD}`);
  });

  it('renders a code fence once, as written', () => {
    const { container } = render(<SimpleMarkdown content={'```\n<b>a & b</b>\n```'} />);
    expect(container.querySelector('pre code')?.textContent).toBe('<b>a & b</b>');
  });

  it('drops the target of a script link and keeps its text', () => {
    const { container } = render(<SimpleMarkdown content="[go](javascript:void)" />);
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toBe('go');
  });

  it('cannot break out of a link attribute', () => {
    const { container } = render(<SimpleMarkdown content={'[x](https://a.example" onmouseover="alert(1))'} />);
    const a = container.querySelector('a')!;
    expect(a.getAttribute('onmouseover')).toBeNull();
    expect(a.getAttribute('href')).toBe('https://a.example" onmouseover="alert(1');
  });

  it('opens web links in a new tab', () => {
    const { container } = render(<SimpleMarkdown content="[site](https://example.com)" />);
    const a = container.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://example.com');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  });
});
