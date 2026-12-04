import type { RequestHandler } from '../http';
import type { SecurityHeadersPolicy } from '../../types';
import { buildContentSecurityPolicy, parseCspDirectives } from './content-security-policy';

export { CSP_BASELINE, buildContentSecurityPolicy, parseCspDirectives } from './content-security-policy';

/** Values of LT_SECURITY_HEADERS. */
export const SECURITY_HEADER_MODES = {
  OFF: 'off',
  ENFORCE: 'enforce',
  REPORT_ONLY: 'report-only',
} as const;

const DEFAULT_REFERRER_POLICY = 'strict-origin-when-cross-origin';
const HEADER_BREAK = /[\r\n]/;

export interface SecurityHeadersEnv {
  mode: string;
  directives: string;
  reportUri: string;
  hsts: string;
}

/** The policy the env asks for, or null when it is off. Throws on an unknown mode. */
export function resolveSecurityHeadersPolicy(env: SecurityHeadersEnv): SecurityHeadersPolicy | null {
  const modes = Object.values(SECURITY_HEADER_MODES) as string[];
  if (!modes.includes(env.mode)) {
    throw new Error(`LT_SECURITY_HEADERS must be one of ${modes.join(', ')}; got "${env.mode}"`);
  }
  if (env.mode === SECURITY_HEADER_MODES.OFF) return null;
  return {
    contentSecurityPolicy: {
      reportOnly: env.mode === SECURITY_HEADER_MODES.REPORT_ONLY,
      directives: env.directives ? parseCspDirectives(env.directives) : undefined,
      reportUri: env.reportUri || undefined,
    },
    strictTransportSecurity: env.hsts || undefined,
  };
}

function assertHeaderValue(name: string, value: string | undefined): void {
  if (value !== undefined && (!value || HEADER_BREAK.test(value))) {
    throw new Error(`${name} must be a single-line header value`);
  }
}

/**
 * Middleware that sets the policy's headers. The CSP is appended, so a
 * host's own policy still applies and both are enforced. Other headers a
 * host already set are kept. Throws on an invalid policy.
 */
export function createSecurityHeadersMiddleware(policy: SecurityHeadersPolicy): RequestHandler {
  const cspOptions = policy.contentSecurityPolicy;
  const csp = cspOptions === false ? null : buildContentSecurityPolicy(cspOptions ?? {});
  const cspHeader = cspOptions && cspOptions.reportOnly ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
  const referrerPolicy = policy.referrerPolicy === false ? undefined : policy.referrerPolicy ?? DEFAULT_REFERRER_POLICY;
  const hsts = policy.strictTransportSecurity;
  assertHeaderValue('referrerPolicy', referrerPolicy);
  assertHeaderValue('strictTransportSecurity', hsts);

  const setIfAbsent = (res: Parameters<RequestHandler>[1], name: string, value: string | undefined) => {
    if (value !== undefined && !res.getHeader(name)) res.setHeader(name, value);
  };

  return (_req, res, next) => {
    res.removeHeader('X-Powered-By');
    if (csp) res.append(cspHeader, csp);
    setIfAbsent(res, 'Referrer-Policy', referrerPolicy);
    setIfAbsent(res, 'X-Content-Type-Options', 'nosniff');
    setIfAbsent(res, 'Strict-Transport-Security', hsts);
    next();
  };
}
