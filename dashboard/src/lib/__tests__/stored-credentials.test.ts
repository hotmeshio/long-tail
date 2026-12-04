import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import {
  STORED_CREDENTIALS_KEY,
  clearStoredCredentials,
  isCredentialRefreshEnabled,
  readStoredCredentials,
  storeCredentials,
} from '../stored-credentials';

const CREDS = { username: 'ana', password: 'pw' };
const win = window as { __LT_CREDENTIAL_REFRESH__?: string };

describe('stored credentials', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => { delete win.__LT_CREDENTIAL_REFRESH__; });

  it('stores and reads credentials by default', () => {
    expect(isCredentialRefreshEnabled()).toBe(true);
    storeCredentials(CREDS);
    expect(JSON.parse(sessionStorage.getItem(STORED_CREDENTIALS_KEY)!)).toEqual(CREDS);
    expect(readStoredCredentials()).toEqual(CREDS);
  });

  it('never stores the password when refresh is off', () => {
    win.__LT_CREDENTIAL_REFRESH__ = 'off';
    expect(isCredentialRefreshEnabled()).toBe(false);
    storeCredentials(CREDS);
    expect(sessionStorage.getItem(STORED_CREDENTIALS_KEY)).toBeNull();
  });

  it('removes credentials left from before refresh was turned off', () => {
    sessionStorage.setItem(STORED_CREDENTIALS_KEY, JSON.stringify(CREDS));
    win.__LT_CREDENTIAL_REFRESH__ = 'off';
    expect(readStoredCredentials()).toBeNull();
    expect(sessionStorage.getItem(STORED_CREDENTIALS_KEY)).toBeNull();
  });

  it('reads nothing from a missing or malformed entry', () => {
    expect(readStoredCredentials()).toBeNull();
    sessionStorage.setItem(STORED_CREDENTIALS_KEY, '{not json');
    expect(readStoredCredentials()).toBeNull();
  });

  it('clears the entry', () => {
    storeCredentials(CREDS);
    clearStoredCredentials();
    expect(sessionStorage.getItem(STORED_CREDENTIALS_KEY)).toBeNull();
  });
});
