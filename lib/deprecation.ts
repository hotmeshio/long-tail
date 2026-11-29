import { loggerRegistry } from './logger';

/** Response headers a deprecated HTTP route sends (RFC 9745 and RFC 8288). */
export const DEPRECATION_HEADER = 'Deprecation';
export const LINK_HEADER = 'Link';

/** The `Link` value naming a deprecated route's successor. */
export function successorLink(path: string): string {
  return `<${path}>; rel="successor-version"`;
}

/** HTTP status for a route that has been retired. */
export const GONE_STATUS = 410;

/** Answer a retired route: 410 Gone, with a `Link` to the route that replaces it. */
export function sendGone(
  res: { setHeader(name: string, value: string): unknown; status(code: number): { json(body: unknown): unknown } },
  successorPath: string,
  message: string,
): void {
  res.setHeader(LINK_HEADER, successorLink(successorPath));
  res.status(GONE_STATUS).json({ error: message, successor: successorPath });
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
