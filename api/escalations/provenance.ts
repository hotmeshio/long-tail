import { BOT_PRINCIPAL_TYPE } from '../../modules/key-scopes';
import type { LTApiAuth } from '../../types/sdk';

/** Metadata keys naming who settled a row. */
export const PROVENANCE_KEYS = {
  RESOLVED_BY: 'resolved_by',
  /** Set only when a bot key resolved the row. */
  RESOLVED_PRINCIPAL: 'resolved_principal',
  RESOLVED_KEY_ID: 'resolved_key_id',
  /** Carried on the cancel event, never written to the row. */
  CANCELLED_BY: 'cancelled_by',
} as const;

/**
 * The outcome patch with the resolver stamped on it. `resolved_by` is always
 * the caller; a bot key also records `resolved_principal: 'bot'` and its key
 * id. The server owns these keys, so a caller's values are dropped.
 */
export function stampResolution(patch: Record<string, any> | undefined, auth: LTApiAuth): Record<string, any> {
  const {
    [PROVENANCE_KEYS.RESOLVED_PRINCIPAL]: _principal,
    [PROVENANCE_KEYS.RESOLVED_KEY_ID]: _keyId,
    ...rest
  } = patch ?? {};
  const bot = auth.principalType === BOT_PRINCIPAL_TYPE;
  return {
    ...rest,
    [PROVENANCE_KEYS.RESOLVED_BY]: auth.userId,
    ...(bot ? { [PROVENANCE_KEYS.RESOLVED_PRINCIPAL]: BOT_PRINCIPAL_TYPE } : {}),
    ...(bot && auth.keyId ? { [PROVENANCE_KEYS.RESOLVED_KEY_ID]: auth.keyId } : {}),
  };
}
