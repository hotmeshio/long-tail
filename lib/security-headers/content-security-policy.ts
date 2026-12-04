import type { ContentSecurityPolicyOptions } from '../../types';

/**
 * The policy the built dashboard runs under: its own scripts, inline styles
 * (React style props and rendered markdown), Google Fonts, blob and data
 * images, the PDF worker, and live updates over WebSocket.
 */
export const CSP_BASELINE: Readonly<Record<string, readonly string[]>> = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  'font-src': ["'self'", 'https://fonts.gstatic.com'],
  'img-src': ["'self'", 'data:', 'blob:'],
  'connect-src': ["'self'", 'ws:', 'wss:'],
  'worker-src': ["'self'", 'blob:'],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'frame-ancestors': ["'self'"],
};

const DIRECTIVE_NAME = /^[a-z][a-z-]*$/;
// A source never carries a directive or header separator.
const UNSAFE_SOURCE = /[;,\s]/;

function assertDirectives(directives: Record<string, string[]>): void {
  for (const [name, sources] of Object.entries(directives)) {
    if (!DIRECTIVE_NAME.test(name)) throw new Error(`CSP directive "${name}" is not a directive name`);
    if (!Array.isArray(sources) || sources.length === 0) throw new Error(`CSP directive "${name}" needs at least one source`);
    for (const source of sources) {
      if (typeof source !== 'string' || !source || UNSAFE_SOURCE.test(source)) {
        throw new Error(`CSP source "${String(source)}" for ${name} must be one token without ; , or spaces`);
      }
    }
  }
}

/** The baseline with the added sources, as a header value. Throws on a malformed directive or source. */
export function buildContentSecurityPolicy(options: ContentSecurityPolicyOptions = {}): string {
  const added = options.directives ?? {};
  assertDirectives(added);
  if (options.reportUri !== undefined && (!options.reportUri || UNSAFE_SOURCE.test(options.reportUri))) {
    throw new Error('CSP reportUri must be one URL without ; , or spaces');
  }

  const merged = new Map<string, string[]>(Object.entries(CSP_BASELINE).map(([name, sources]) => [name, [...sources]]));
  for (const [name, sources] of Object.entries(added)) {
    // An added source replaces 'none'.
    const current = (merged.get(name) ?? []).filter((source) => source !== "'none'");
    merged.set(name, [...new Set([...current, ...sources])]);
  }
  if (options.reportUri) merged.set('report-uri', [options.reportUri]);

  return [...merged].map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ');
}

/** Parse `directive source ...; directive source ...` into added sources. */
export function parseCspDirectives(value: string): Record<string, string[]> {
  const directives: Record<string, string[]> = {};
  for (const part of value.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/).filter(Boolean);
    if (!name) continue;
    directives[name] = [...(directives[name] ?? []), ...sources];
  }
  assertDirectives(directives);
  return directives;
}
