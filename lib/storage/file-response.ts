import { mimeFromPath } from './mime';

/** How served files of an active type (HTML, SVG, XML, script) reach the browser. */
export const FILE_ACTIVE_CONTENT_MODES = {
  /** Shown inline in an isolated origin: scripts run without the app's session. */
  SANDBOX: 'sandbox',
  /** Always downloaded. */
  ATTACHMENT: 'attachment',
  /** Shown inline on the app's origin. */
  INLINE: 'inline',
} as const;
export type FileActiveContentMode = (typeof FILE_ACTIVE_CONTENT_MODES)[keyof typeof FILE_ACTIVE_CONTENT_MODES];

/** Types a browser can run script from when opened as a page. */
export const ACTIVE_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'text/html',
  'image/svg+xml',
  'application/xml',
  'application/javascript',
]);

const FILE_SANDBOX_POLICY = 'sandbox allow-scripts';
const FILE_CACHE_CONTROL = 'private, max-age=300';

/** The configured mode, or a thrown error naming the env var when it is not one. */
export function resolveFileActiveContentMode(value: string): FileActiveContentMode {
  const modes = Object.values(FILE_ACTIVE_CONTENT_MODES) as string[];
  if (!modes.includes(value)) {
    throw new Error(`LT_FILE_ACTIVE_CONTENT must be one of ${modes.join(', ')}; got "${value}"`);
  }
  return value as FileActiveContentMode;
}

/** Response headers for serving a stored file. */
export function buildFileResponseHeaders(filePath: string, mode: FileActiveContentMode): Record<string, string> {
  const contentType = mimeFromPath(filePath);
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Cache-Control': FILE_CACHE_CONTROL,
    'X-Content-Type-Options': 'nosniff',
  };
  if (!ACTIVE_CONTENT_TYPES.has(contentType)) return headers;
  if (mode === FILE_ACTIVE_CONTENT_MODES.SANDBOX) headers['Content-Security-Policy'] = FILE_SANDBOX_POLICY;
  if (mode === FILE_ACTIVE_CONTENT_MODES.ATTACHMENT) headers['Content-Disposition'] = 'attachment';
  return headers;
}
