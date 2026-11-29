import { subHours, subDays, subWeeks, subMonths } from 'date-fns';
import { getDisplayTimeZone } from '../../../../lib/display-zone';
import type {
  RetentionAgeUnit,
  RetentionPlanRequest,
  RetentionProtectedCounts,
  RetentionTarget,
  RetentionTargetPolicy,
} from '../../../../api/retention';

export const DAY_MS = 86_400_000;

export const TARGET_ORDER: RetentionTarget[] = ['jobs', 'worker_streams', 'engine_streams', 'escalations'];

/** Tables a new cleanup leaves unchecked until the operator opts in. Escalations are the operational record. */
export const OPT_IN_TARGETS: ReadonlySet<RetentionTarget> = new Set<RetentionTarget>(['escalations']);

const STREAM_TARGETS: ReadonlySet<RetentionTarget> = new Set<RetentionTarget>(['worker_streams', 'engine_streams']);

/** Message tables: the only ones with a dead-letter choice. */
export const isStreamTarget = (target: RetentionTarget): boolean => STREAM_TARGETS.has(target);

export const AGE_UNITS: Array<{ value: RetentionAgeUnit; label: string }> = [
  { value: 'hours', label: 'hours' },
  { value: 'days', label: 'days' },
  { value: 'weeks', label: 'weeks' },
  { value: 'months', label: 'months' },
];

export const AGE_PRESETS: Array<{ label: string; amount: number; unit: RetentionAgeUnit }> = [
  { label: '30 days', amount: 30, unit: 'days' },
  { label: '60 days', amount: 60, unit: 'days' },
  { label: '90 days', amount: 90, unit: 'days' },
  { label: '4 months', amount: 4, unit: 'months' },
  { label: '6 months', amount: 6, unit: 'months' },
  { label: '1 year', amount: 12, unit: 'months' },
];

/** What happened to a row for it to count toward a target's age. */
export const TARGET_VERB: Record<RetentionTarget, string> = {
  jobs: 'completed',
  worker_streams: 'processed',
  engine_streams: 'processed',
  escalations: 'ended',
};

export const TARGET_NOUN: Record<RetentionTarget, string> = {
  jobs: 'jobs',
  worker_streams: 'worker messages',
  engine_streams: 'engine messages',
  escalations: 'escalations',
};

/** How a scope sentence names the rows it deletes: "Deletes jobs completed before ...". */
const DELETE_PHRASE: Record<RetentionTarget, string> = {
  jobs: 'jobs completed',
  worker_streams: 'worker messages processed',
  engine_streams: 'engine messages processed',
  escalations: 'escalations that ended',
};

/** The age question above each control. */
export const AGE_QUESTION: Record<RetentionTarget, string> = {
  jobs: 'Choose how long ago a row must have been completed.',
  worker_streams: 'Choose how long ago a row must have been processed.',
  engine_streams: 'Choose how long ago a row must have been processed.',
  escalations: 'Choose how long ago an escalation must have ended.',
};

/** What a minimum keeps: "This deployment keeps everything completed in the last 30 days." */
const MINIMUM_KEEPS: Record<RetentionTarget, string> = {
  jobs: 'everything completed',
  worker_streams: 'everything processed',
  engine_streams: 'everything processed',
  escalations: 'every escalation that ended',
};

/** Reasons a row in scope stays, in reading order. */
export const KEPT_REASONS: Array<{ key: keyof RetentionProtectedCounts; label: string }> = [
  { key: 'open', label: 'Still running' },
  { key: 'inRetention', label: 'Inside engine retention' },
  { key: 'newerThanCutoff', label: 'Completed after the cutoff' },
  { key: 'pendingEscalation', label: 'Pending escalation' },
  { key: 'openOrigin', label: 'Root workflow running' },
  { key: 'newerThanCutoffMessages', label: 'Processed after the cutoff' },
  { key: 'deadLettered', label: 'Dead letters' },
  { key: 'unprocessed', label: 'Unprocessed' },
  { key: 'pending', label: 'Still pending' },
  { key: 'newerThanCutoffEnded', label: 'Ended after the cutoff' },
  { key: 'openReference', label: 'Outcome awaiting delivery' },
];

export type AgeMode = 'age' | 'date';

/** The form state for one target. Strings hold raw input until submitted. */
export interface TargetScope {
  target: RetentionTarget;
  included: boolean;
  mode: AgeMode;
  amount: string;
  unit: RetentionAgeUnit;
  /** A datetime-local value: yyyy-MM-ddTHH:mm in the viewer's clock. */
  date: string;
  includeDeadLettered: boolean;
}

export function defaultScope(policy: RetentionTargetPolicy): TargetScope {
  return {
    target: policy.target,
    included: !OPT_IN_TARGETS.has(policy.target),
    mode: 'age',
    amount: String(policy.suggestedDays),
    unit: 'days',
    date: '',
    includeDeadLettered: false,
  };
}

/** A short label for a tab: "Older than 90 days" or "Before Sun, Aug 30, 2026, 8:00 AM". */
export function summarizeTargetScope(scope: TargetScope, now: Date): string {
  if (scope.mode === 'age') {
    const n = Number(scope.amount);
    if (!Number.isFinite(n) || n <= 0) return 'Choose an age';
    const unit = n === 1 ? scope.unit.replace(/s$/, '') : scope.unit;
    return `Older than ${n} ${unit}`;
  }
  const before = scopeBefore(scope, now);
  return before ? `Before ${formatInstant(before)}` : 'Choose a date';
}

/** The instant `amount unit` before `now`, or null when the amount is not a positive number. */
export function ageToBefore(amount: string, unit: RetentionAgeUnit, now: Date): Date | null {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return null;
  switch (unit) {
    case 'hours': return subHours(now, n);
    case 'days': return subDays(now, n);
    case 'weeks': return subWeeks(now, n);
    case 'months': return subMonths(now, n);
  }
}

/** The cutoff a scope resolves to, or null while its input is incomplete. */
export function scopeBefore(scope: TargetScope, now: Date): Date | null {
  if (scope.mode === 'age') return ageToBefore(scope.amount, scope.unit, now);
  if (!scope.date) return null;
  const d = new Date(scope.date);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function ageInDays(before: Date, now: Date): number {
  return (now.getTime() - before.getTime()) / DAY_MS;
}

/** The deployment's minimum retention for a target, in one plain sentence. */
export function minimumSentence(policy: RetentionTargetPolicy): string {
  return policy.floorDays > 0
    ? `This deployment keeps ${MINIMUM_KEEPS[policy.target]} in the last ${policy.floorDays} days.`
    : 'This deployment allows any age.';
}

/** True when a preset age reaches inside the target's minimum retention. */
export function presetInsideMinimum(amount: number, unit: RetentionAgeUnit, policy: RetentionTargetPolicy, now: Date): boolean {
  const before = ageToBefore(String(amount), unit, now);
  return !before || ageInDays(before, now) < policy.floorDays;
}

/** A message naming the minimum when the cutoff is too recent; null when it is allowed. */
export function floorMessage(before: Date | null, policy: RetentionTargetPolicy, now: Date): string | null {
  if (!before) return null;
  if (before.getTime() > now.getTime()) return 'Choose a moment in the past.';
  if (ageInDays(before, now) < policy.floorDays) {
    return `Inside this deployment's ${policy.floorDays}-day minimum for ${policy.label.toLowerCase()}. Choose ${policy.floorDays} days or older.`;
  }
  return null;
}

/** A readable instant in the viewer's display zone: "Sat, Aug 30, 2026, 8:00 AM". */
export function formatInstant(value: Date | string): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  const timeZone = getDisplayTimeZone() ?? undefined;
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(d);
}

const ISO_INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;

/** Rewrites ISO instants inside server text as readable local instants. */
export function humanizeInstants(text: string): string {
  return text.replace(ISO_INSTANT, (iso) => formatInstant(iso));
}

/** The live sentence under an age control. */
export function describeScope(target: RetentionTarget, before: Date): string {
  const tail = target === 'jobs' ? ', with their attributes' : '';
  return `Deletes ${DELETE_PHRASE[target]} before ${formatInstant(before)}${tail}.`;
}

/** A datetime-local value for an instant, in the viewer's local clock. */
export function toDateTimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The phrase check: same words, any case, surrounding and repeated spaces ignored. */
export function confirmMatches(input: string, phrase: string): boolean {
  const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  return phrase.length > 0 && normalize(input) === normalize(phrase);
}

export function buildPlanRequest(
  appId: string,
  scopes: TargetScope[],
  rehearse: boolean,
): RetentionPlanRequest {
  const targets = scopes
    .filter((s) => s.included)
    .map((s) => {
      const base = s.mode === 'age'
        ? { target: s.target, olderThan: { amount: Number(s.amount), unit: s.unit } }
        : { target: s.target, before: new Date(s.date).toISOString() };
      return isStreamTarget(s.target) ? { ...base, includeDeadLettered: s.includeDeadLettered } : base;
    });
  return { appId, targets, rehearse };
}

/** A request for one suggested step: the same app, one target, an exact cutoff. */
export function buildStepRequest(appId: string, target: RetentionTarget, before: string): RetentionPlanRequest {
  return { appId, targets: [{ target, before }], rehearse: false };
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** Bytes in at most four digits and no space, for the tightest tiles: "123MB", "57MB", "2.8MB". */
export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0B';
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), BYTE_UNITS.length - 1);
  const value = bytes / 1024 ** exp;
  return `${value >= 10 || exp === 0 ? Math.round(value) : value.toFixed(1)}${BYTE_UNITS[exp]}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), BYTE_UNITS.length - 1);
  const value = bytes / 1024 ** exp;
  return `${value >= 100 || exp === 0 ? Math.round(value) : value.toFixed(1)} ${BYTE_UNITS[exp]}`;
}

/** A spoken duration for an estimate: "about 4 minutes", "about 2 hours". */
export function formatEstimate(seconds: number | null): string {
  if (seconds == null) return 'Measured once the run starts';
  if (seconds < 60) return 'under a minute';
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `about ${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round((seconds / 3600) * 10) / 10;
  return `about ${hours} hours`;
}

/** Remaining time as m:ss, floored at zero. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function percentOf(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.min(100, Math.max(0, (part / whole) * 100));
}

/** Clamp a raw numeric input into policy bounds; null when it is not a number. */
export function clampToBounds(raw: string, min: number, max: number): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}
