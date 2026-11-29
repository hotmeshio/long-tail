import { createHash, createHmac, timingSafeEqual } from 'crypto';

import { config } from '../../modules/config';
import type { RetentionPlanTarget, RetentionScopeTarget, RetentionSessionTargetSummary } from '../../types/retention';

import { RetentionError } from './errors';
import { isRetentionTarget } from './policy';

const TOKEN_VERSION = 1;
const KEY_CONTEXT = 'lt-retention-plan';

/** What a signed plan carries. Execution trusts nothing else from the caller. */
export interface PlanPayload {
  v: typeof TOKEN_VERSION;
  id: string;
  appId: string;
  asOf: string;
  targets: RetentionPlanTarget[];
  totalEligible: number;
  /** The relative ages the plan represents. */
  scope: RetentionScopeTarget[];
  /** What the dry run found, kept with the session. */
  summary: RetentionSessionTargetSummary[];
  createdBy: string;
  createdAt: string;
  expiresAt: string;
}

export function signingReady(): boolean {
  return Boolean(config.JWT_SECRET);
}

export function assertSigningReady(): void {
  if (!signingReady()) {
    throw new RetentionError(503, 'retention plans are signed with JWT_SECRET; set it to enable guided retention');
  }
}

function signingKey(): Buffer {
  return createHmac('sha256', config.JWT_SECRET).update(KEY_CONTEXT).digest();
}

function sign(body: string): string {
  return createHmac('sha256', signingKey()).update(body).digest('base64url');
}

/** A short, stable id for a plan's content. */
export function planIdFor(content: Omit<PlanPayload, 'id' | 'v'>): string {
  return createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 12);
}

export function signPlan(payload: PlanPayload): string {
  assertSigningReady();
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${sign(body)}`;
}

function isPlanPayload(value: any): value is PlanPayload {
  return value
    && value.v === TOKEN_VERSION
    && typeof value.id === 'string'
    && typeof value.appId === 'string'
    && typeof value.asOf === 'string'
    && typeof value.createdBy === 'string'
    && typeof value.expiresAt === 'string'
    && Number.isInteger(value.totalEligible)
    && Array.isArray(value.scope)
    && Array.isArray(value.summary)
    && Array.isArray(value.targets)
    && value.targets.every((t: any) => isRetentionTarget(t?.target) && typeof t.before === 'string' && Number.isInteger(t.eligible));
}

/** The plan a token carries, when its signature holds and it has not expired. */
export function verifyPlan(token: unknown, now: Date): PlanPayload {
  assertSigningReady();
  if (typeof token !== 'string' || !token.includes('.')) {
    throw new RetentionError(400, 'token is the plan token returned by the dry run');
  }
  const [body, signature] = token.split('.', 2);
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(signature ?? '');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    throw new RetentionError(400, 'token signature does not match; review again');
  }
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new RetentionError(400, 'token is unreadable; review again');
  }
  if (!isPlanPayload(payload)) throw new RetentionError(400, 'token is unreadable; review again');
  if (new Date(payload.expiresAt).getTime() <= now.getTime()) {
    throw new RetentionError(410, `plan ${payload.id} expired at ${payload.expiresAt}; review again`);
  }
  return payload;
}

/** The phrase an operator types to start a plan. */
export function confirmPhrase(totalEligible: number, appId: string): string {
  return `DELETE ${totalEligible.toLocaleString('en-US')} FROM ${appId}`;
}

function normalizePhrase(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase();
}

export function confirmMatches(input: unknown, phrase: string): boolean {
  return typeof input === 'string' && normalizePhrase(input) === normalizePhrase(phrase);
}
