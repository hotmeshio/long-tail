/** Values of LT_DASHBOARD_CREDENTIAL_REFRESH. */
export const CREDENTIAL_REFRESH_MODES = {
  /** The dashboard keeps the tab's sign-in credentials to renew an expiring token. */
  STORED: 'stored',
  /** The password is never stored; an expired token returns to sign-in. */
  OFF: 'off',
} as const;
export type CredentialRefreshMode = (typeof CREDENTIAL_REFRESH_MODES)[keyof typeof CREDENTIAL_REFRESH_MODES];

/** The configured mode, or a thrown error naming the env var when it is not one. */
export function resolveCredentialRefreshMode(value: string): CredentialRefreshMode {
  const modes = Object.values(CREDENTIAL_REFRESH_MODES) as string[];
  if (!modes.includes(value)) {
    throw new Error(`LT_DASHBOARD_CREDENTIAL_REFRESH must be one of ${modes.join(', ')}; got "${value}"`);
  }
  return value as CredentialRefreshMode;
}

/** The body of /config.js: the dashboard's runtime settings, as script. */
export function buildDashboardConfigScript(basePath: string, credentialRefresh: CredentialRefreshMode): string {
  const lines = [`window.__LT_BASE__=${JSON.stringify(basePath)};`];
  if (credentialRefresh !== CREDENTIAL_REFRESH_MODES.STORED) {
    lines.push(`window.__LT_CREDENTIAL_REFRESH__=${JSON.stringify(credentialRefresh)};`);
  }
  return lines.join('');
}
