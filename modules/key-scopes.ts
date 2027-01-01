/**
 * Bot key scopes on /api. A bot key that carries scopes but not `api:write`
 * reads only: mutating requests are refused (enforce) or logged
 * (report-only). A key with no scopes, a person's token and OAuth tokens are
 * never affected. Off by default.
 */
import type { Request, Response, NextFunction, RequestHandler } from '../lib/http';
import { loggerRegistry } from '../lib/logger';

/** Values of LT_KEY_SCOPE_ENFORCEMENT. */
export const KEY_SCOPE_MODES = {
  OFF: 'off',
  REPORT_ONLY: 'report-only',
  ENFORCE: 'enforce',
} as const;

export const API_WRITE_SCOPE = 'api:write';
export const BOT_PRINCIPAL_TYPE = 'bot';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** POST routes under /api that only read, so a read-scoped key may call them. */
export const READ_STYLE_POSTS: ReadonlySet<string> = new Set([
  '/escalations/search-by-facets',
  '/escalations/aggregate-by-facets',
  '/escalations/timeline-by-facet',
  '/escalations/related',
  '/escalations/related/rows',
  '/labels/preview',
  '/maintenance/retention/schedules/preview',
]);

/** The mode, or a throw naming LT_KEY_SCOPE_ENFORCEMENT when it is unknown. */
export function resolveKeyScopeMode(value: string): string {
  const modes = Object.values(KEY_SCOPE_MODES) as string[];
  if (!modes.includes(value)) {
    throw new Error(`LT_KEY_SCOPE_ENFORCEMENT must be one of ${modes.join(', ')}; got "${value}"`);
  }
  return value;
}

/** Whether this request writes with a bot key whose scopes leave out api:write. */
export function lacksWriteScope(req: Request): boolean {
  const auth = req.auth as { principalType?: string; scopes?: unknown } | undefined;
  if (auth?.principalType !== BOT_PRINCIPAL_TYPE) return false;
  const scopes = Array.isArray(auth.scopes) ? auth.scopes : [];
  if (scopes.length === 0 || scopes.includes(API_WRITE_SCOPE)) return false;
  if (READ_METHODS.has(req.method)) return false;
  const path = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
  return !(req.method === 'POST' && READ_STYLE_POSTS.has(path));
}

/** Middleware for the mode. Mount after authentication. */
export function createKeyScopeGuard(mode: string): RequestHandler {
  resolveKeyScopeMode(mode);
  return (req: Request, res: Response, next: NextFunction) => {
    if (mode === KEY_SCOPE_MODES.OFF || !lacksWriteScope(req)) return next();
    const message = `This API key lacks the ${API_WRITE_SCOPE} scope`;
    if (mode === KEY_SCOPE_MODES.REPORT_ONLY) {
      loggerRegistry.warn(`[lt-auth] ${message} (report-only): ${req.method} ${req.originalUrl} by ${req.auth?.userId}`);
      return next();
    }
    res.status(403).json({ error: message });
  };
}
