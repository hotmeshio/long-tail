/**
 * Sign-in credentials kept for the tab's session so an expiring password
 * token renews without a prompt. A deployment turns this off with
 * LT_DASHBOARD_CREDENTIAL_REFRESH=off; the server then injects
 * `window.__LT_CREDENTIAL_REFRESH__ = "off"` and the password is never
 * stored, so an expired token returns to sign-in.
 */

export const STORED_CREDENTIALS_KEY = 'lt_credentials';
export const CREDENTIAL_REFRESH_OFF = 'off';

export interface StoredCredentials {
  username: string;
  password: string;
}

export function isCredentialRefreshEnabled(): boolean {
  return (window as { __LT_CREDENTIAL_REFRESH__?: string }).__LT_CREDENTIAL_REFRESH__ !== CREDENTIAL_REFRESH_OFF;
}

export function storeCredentials(credentials: StoredCredentials): void {
  if (isCredentialRefreshEnabled()) sessionStorage.setItem(STORED_CREDENTIALS_KEY, JSON.stringify(credentials));
}

/** The stored credentials, or null. With refresh off, any left from before are removed. */
export function readStoredCredentials(): StoredCredentials | null {
  if (!isCredentialRefreshEnabled()) {
    sessionStorage.removeItem(STORED_CREDENTIALS_KEY);
    return null;
  }
  const raw = sessionStorage.getItem(STORED_CREDENTIALS_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredCredentials;
  } catch {
    return null;
  }
}

export function clearStoredCredentials(): void {
  sessionStorage.removeItem(STORED_CREDENTIALS_KEY);
}
