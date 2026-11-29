import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { config } from '../../../modules/config';
import {
  confirmMatches, confirmPhrase, planIdFor, signPlan, signingReady, verifyPlan,
} from '../../../services/retention/plan-token';
import { RetentionError } from '../../../services/retention/errors';
import { NOW, planPayload } from '../../helpers/retention-fixtures';

let saved: string;
beforeEach(() => { saved = config.JWT_SECRET; (config as any).JWT_SECRET = 'retention-test-secret'; });
afterEach(() => { (config as any).JWT_SECRET = saved; });

function statusOf(fn: () => unknown): number | undefined {
  try { fn(); } catch (err) { return err instanceof RetentionError ? err.status : -1; }
  return undefined;
}

describe('plan tokens', () => {
  it('round-trips a signed plan', () => {
    const payload = planPayload();
    expect(verifyPlan(signPlan(payload), NOW)).toEqual(payload);
  });

  it('refuses a tampered body or signature with 400', () => {
    const token = signPlan(planPayload());
    const [body, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...planPayload(), totalEligible: 999_999 })).toString('base64url');
    expect(statusOf(() => verifyPlan(`${forged}.${sig}`, NOW))).toBe(400);
    expect(statusOf(() => verifyPlan(`${body}.${sig.slice(0, -2)}xx`, NOW))).toBe(400);
    expect(statusOf(() => verifyPlan('not-a-token', NOW))).toBe(400);
    expect(statusOf(() => verifyPlan(undefined, NOW))).toBe(400);
  });

  it('refuses a token signed with another secret', () => {
    const token = signPlan(planPayload());
    (config as any).JWT_SECRET = 'rotated';
    expect(statusOf(() => verifyPlan(token, NOW))).toBe(400);
  });

  it('refuses an expired plan with 410', () => {
    const token = signPlan(planPayload());
    expect(statusOf(() => verifyPlan(token, new Date(NOW.getTime() + 900_001)))).toBe(410);
  });

  it('fails loud with 503 when JWT_SECRET is unset', () => {
    (config as any).JWT_SECRET = '';
    expect(signingReady()).toBe(false);
    expect(statusOf(() => signPlan(planPayload()))).toBe(503);
    expect(statusOf(() => verifyPlan('a.b', NOW))).toBe(503);
  });

  it('derives a stable short id from plan content', () => {
    const { v: _v, id: _id, ...content } = planPayload();
    expect(planIdFor(content)).toMatch(/^[0-9a-f]{12}$/);
    expect(planIdFor(content)).toBe(planIdFor({ ...content }));
    expect(planIdFor({ ...content, totalEligible: 101 })).not.toBe(planIdFor(content));
  });
});

describe('confirmation phrase', () => {
  it('formats the count with en-US separators', () => {
    expect(confirmPhrase(48_210, 'durable')).toBe('DELETE 48,210 FROM durable');
  });

  it('matches ignoring case and surrounding or repeated spaces', () => {
    const phrase = confirmPhrase(48_210, 'durable');
    expect(confirmMatches('  delete   48,210 from DURABLE ', phrase)).toBe(true);
    expect(confirmMatches('DELETE 48210 FROM durable', phrase)).toBe(false);
    expect(confirmMatches('DELETE 48,211 FROM durable', phrase)).toBe(false);
    expect(confirmMatches(undefined, phrase)).toBe(false);
  });
});
