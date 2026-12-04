import { describe, it, expect } from 'vitest';

// Sources are read through Vite's import.meta.glob (?raw), so the scan needs no Node fs.
const sources = import.meta.glob(['/src/**/*.ts', '/src/**/*.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

// Each of these escapes every value it places in markup.
const ALLOWED_SINKS = new Set([
  '/src/components/common/display/MarkdownRenderer.tsx',
  '/src/components/common/display/SimpleMarkdown.tsx',
  '/src/components/labels/LabelSheetPreview.tsx',
  '/src/lib/print-sheet.ts',
]);

const HTML_SINK = /dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write\(/;

function isSource(path: string): boolean {
  return !path.includes('/__tests__/') && !path.startsWith('/src/test/') && !/\.test\.tsx?$/.test(path);
}

describe('HTML sink boundary', () => {
  it('only the escaping renderers write HTML strings into the page', () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => isSource(path) && !ALLOWED_SINKS.has(path))
      .filter(([, src]) => HTML_SINK.test(src))
      .map(([path]) => path);

    expect(offenders).toEqual([]);
  });

  it('every allowed sink still exists and still writes HTML', () => {
    for (const sink of ALLOWED_SINKS) expect(HTML_SINK.test(sources[sink] ?? '')).toBe(true);
  });
});
