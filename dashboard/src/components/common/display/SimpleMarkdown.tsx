import { escapeHtml } from '../../../lib/escape-html';
import { resolveSafeHref } from '../../../lib/safe-url';

/**
 * Lightweight markdown-to-HTML renderer for simple patterns.
 * No external dependency — handles bold, italic, code, links, headers, lists.
 * Input text is escaped first, so it never renders as markup.
 */

function renderLink(text: string, escapedUrl: string): string {
  const href = resolveSafeHref(escapedUrl);
  return href === null
    ? text
    : `<a href="${href}" class="text-accent-primary hover:underline" target="_blank" rel="noopener noreferrer">${text}</a>`;
}

function renderInline(text: string): string {
  return text
    // Code spans
    .replace(/`([^`]+)`/g, '<code class="px-1 py-0.5 bg-surface-sunken rounded text-xs font-mono">$1</code>')
    // Bold + italic
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    // Bold
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    // Italic
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    // Links
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => renderLink(label, url));
}

/**
 * `inherit` renders text at the surrounding size and tone, for display copy
 * set large by its container (the scan station). `compact` and the default
 * set their own small sizes.
 */
export function SimpleMarkdown({ content: source, compact, inherit }: { content: string; compact?: boolean; inherit?: boolean }) {
  const content = escapeHtml(source);
  // Extract fenced code blocks before line-by-line processing
  const segments: Array<{ type: 'code'; lang: string; code: string } | { type: 'text'; text: string }> = [];
  const fencePattern = /^```(\w*)\n([\s\S]*?)^```$/gm;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = fencePattern.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', text: content.slice(lastIndex, match.index) });
    }
    segments.push({ type: 'code', lang: match[1], code: match[2].replace(/\n$/, '') });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < content.length) {
    segments.push({ type: 'text', text: content.slice(lastIndex) });
  }

  const sizeClasses = inherit
    ? { text: '', heading: '', list: '', code: 'text-[0.85em]', tone: '' }
    : compact
      ? { text: 'text-xs', heading: 'text-xs', list: 'text-xs', code: 'text-2xs', tone: 'text-text-secondary' }
      : { text: 'text-sm', heading: 'text-sm', list: 'text-sm', code: 'text-xs', tone: 'text-text-secondary' };

  const allParts: string[] = [];
  for (const segment of segments) {
    if (segment.type === 'code') {
      allParts.push(
        `<pre class="my-2 p-2.5 bg-surface-sunken rounded-md overflow-x-auto"><code class="${sizeClasses.code} font-mono text-text-secondary leading-relaxed">${segment.code}</code></pre>`,
      );
      continue;
    }
    allParts.push(...renderTextBlock(segment.text, sizeClasses));
  }

  return (
    <div
      className={inherit ? undefined : 'prose-sm'}
      dangerouslySetInnerHTML={{ __html: allParts.join('\n') }}
    />
  );
}

function renderTextBlock(
  text: string,
  sz: { text: string; heading: string; list: string; code: string; tone: string },
): string[] {
  const lines = text.split('\n');
  const htmlParts: string[] = [];
  let inList = false;
  let inTable = false;
  let tableRows: string[][] = [];

  for (const line of lines) {
    const trimmed = line.trim();

    // Table rows
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const cells = trimmed.slice(1, -1).split('|').map((c) => c.trim());
      // Skip separator rows (|---|---|)
      if (cells.every((c) => /^[-:]+$/.test(c))) continue;
      if (!inTable) {
        inTable = true;
        tableRows = [];
      }
      tableRows.push(cells);
      continue;
    }
    if (inTable) {
      inTable = false;
      const [header, ...body] = tableRows;
      htmlParts.push('<div class="overflow-x-auto my-2"><table class="text-xs w-full"><thead><tr>');
      for (const h of header) {
        htmlParts.push(`<th class="text-left py-1 px-2 border-b border-border text-text-secondary font-medium">${renderInline(h)}</th>`);
      }
      htmlParts.push('</tr></thead><tbody>');
      for (const row of body) {
        htmlParts.push('<tr>');
        for (const cell of row) {
          htmlParts.push(`<td class="py-1 px-2 border-b border-border/50">${renderInline(cell)}</td>`);
        }
        htmlParts.push('</tr>');
      }
      htmlParts.push('</tbody></table></div>');
      tableRows = [];
    }

    // Empty line
    if (!trimmed) {
      if (inList) { htmlParts.push('</ul>'); inList = false; }
      continue;
    }

    // Headers
    if (trimmed.startsWith('### ')) {
      if (inList) { htmlParts.push('</ul>'); inList = false; }
      htmlParts.push(`<h4 class="${sz.heading} font-semibold text-text-primary mt-3 mb-1">${renderInline(trimmed.slice(4))}</h4>`);
      continue;
    }
    if (trimmed.startsWith('## ')) {
      if (inList) { htmlParts.push('</ul>'); inList = false; }
      htmlParts.push(`<h3 class="${sz.heading} font-semibold text-text-primary mt-3 mb-1">${renderInline(trimmed.slice(3))}</h3>`);
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(trimmed)) {
      if (inList) { htmlParts.push('</ul>'); inList = false; }
      htmlParts.push('<hr class="border-border my-3" />');
      continue;
    }

    // List items
    if (/^[-*] /.test(trimmed)) {
      if (!inList) { htmlParts.push('<ul class="space-y-1 my-1">'); inList = true; }
      htmlParts.push(`<li class="${sz.list} ${sz.tone} flex gap-2"><span class="text-text-tertiary shrink-0">-</span><span>${renderInline(trimmed.slice(2))}</span></li>`);
      continue;
    }

    // Paragraph
    if (inList) { htmlParts.push('</ul>'); inList = false; }
    htmlParts.push(`<p class="${sz.text} ${sz.tone} my-1">${renderInline(trimmed)}</p>`);
  }

  // Flush any remaining table
  if (inTable && tableRows.length) {
    const [header, ...body] = tableRows;
    htmlParts.push('<div class="overflow-x-auto my-2"><table class="text-xs w-full"><thead><tr>');
    for (const h of header) {
      htmlParts.push(`<th class="text-left py-1 px-2 border-b border-border text-text-secondary font-medium">${renderInline(h)}</th>`);
    }
    htmlParts.push('</tr></thead><tbody>');
    for (const row of body) {
      htmlParts.push('<tr>');
      for (const cell of row) {
        htmlParts.push(`<td class="py-1 px-2 border-b border-border/50">${renderInline(cell)}</td>`);
      }
      htmlParts.push('</tr>');
    }
    htmlParts.push('</tbody></table></div>');
  }

  if (inList) htmlParts.push('</ul>');

  return htmlParts;
}
