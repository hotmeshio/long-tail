/**
 * Security headers on every Long Tail response. Absent means none are set.
 */
export interface SecurityHeadersPolicy {
  /** Content-Security-Policy. Default: enforced with the dashboard baseline. `false` sets none. */
  contentSecurityPolicy?: ContentSecurityPolicyOptions | false;
  /** Referrer-Policy. Default: `strict-origin-when-cross-origin`. `false` sets none. */
  referrerPolicy?: string | false;
  /** Strict-Transport-Security value. Default: none; set it when the app is served only over HTTPS. */
  strictTransportSecurity?: string;
}

export interface ContentSecurityPolicyOptions {
  /** Send as Content-Security-Policy-Report-Only: violations are reported, nothing is blocked. */
  reportOnly?: boolean;
  /** Sources added to the baseline, per directive, e.g. `{ 'frame-src': ['https://forms.example.com'] }`. */
  directives?: Record<string, string[]>;
  /** Where browsers send violation reports. */
  reportUri?: string;
}
