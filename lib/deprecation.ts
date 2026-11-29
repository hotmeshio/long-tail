import { loggerRegistry } from './logger';

/** Response headers a deprecated HTTP route sends (RFC 9745 and RFC 8288). */
export const DEPRECATION_HEADER = 'Deprecation';
export const LINK_HEADER = 'Link';

/** The `Link` value naming a deprecated route's successor. */
export function successorLink(path: string): string {
  return `<${path}>; rel="successor-version"`;
}

const warned = new Set<string>();

/** Log a deprecation once per process for each key; later calls stay quiet. */
export function warnDeprecatedOnce(key: string, message: string, context?: Record<string, unknown>): void {
  if (warned.has(key)) return;
  warned.add(key);
  loggerRegistry.warn(message, { deprecated: key, ...context });
}

/** Forget which deprecations were logged. Used in tests. */
export function resetDeprecationWarnings(): void {
  warned.clear();
}
