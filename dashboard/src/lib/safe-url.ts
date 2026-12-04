import { escapeHtml, unescapeHtml } from './escape-html';

/** Schemes a markdown link may use. */
export const LINK_SCHEMES = ['http', 'https', 'mailto', 'tel'] as const;

/** Schemes a page navigation or an embedded frame may use. */
export const WEB_SCHEMES = ['http', 'https'] as const;

const SCHEME_PATTERN = /^([a-z][a-z0-9+.-]*):/i;

// Browsers drop control characters and whitespace when parsing a URL, so
// `java\tscript:` runs as `javascript:`. The scheme is read the same way.
const IGNORED_URL_CHARS = /[\u0000- \u007f]/g;

/**
 * The value when it is safe to use as a URL, else null. A value with a
 * scheme must use one of `schemes`; a value without one is relative and
 * stays on the current origin.
 */
export function resolveSafeUrl(value: string, schemes: readonly string[]): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const scheme = SCHEME_PATTERN.exec(trimmed.replace(IGNORED_URL_CHARS, ''))?.[1];
  if (scheme === undefined) return trimmed;
  return schemes.includes(scheme.toLowerCase()) ? trimmed : null;
}

/**
 * A link target from HTML-escaped markdown, re-escaped for a quoted
 * attribute, or null when its scheme is not allowed.
 */
export function resolveSafeHref(escapedUrl: string, schemes: readonly string[] = LINK_SCHEMES): string | null {
  const url = resolveSafeUrl(unescapeHtml(escapedUrl), schemes);
  return url === null ? null : escapeHtml(url);
}
