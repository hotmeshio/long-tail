import type {
  RetentionAgeUnit,
  RetentionProtectedCounts,
  RetentionScopeTarget,
  RetentionSession,
  RetentionSurvey,
  RetentionTarget,
} from '../../../../api/retention';
import { formatCount } from '../../../../lib/format';
import { TARGET_NOUN, TARGET_ORDER, formatInstant } from './helpers';

/** Labels for the tightest overview tiles. */
export const TARGET_TINY: Record<RetentionTarget, string> = {
  jobs: 'Jobs',
  worker_streams: 'Wrk',
  engine_streams: 'Eng',
  escalations: 'Esc',
};

export const TARGET_SHORT: Record<RetentionTarget, string> = {
  jobs: 'Jobs',
  worker_streams: 'Worker',
  engine_streams: 'Engine',
  escalations: 'Escalations',
};

const UNIT_SHORT: Record<RetentionAgeUnit, string> = {
  hours: 'h',
  days: 'd',
  weeks: 'w',
  months: 'mo',
};

const byTargetOrder = <T extends { target: RetentionTarget }>(a: T, b: T) =>
  TARGET_ORDER.indexOf(a.target) - TARGET_ORDER.indexOf(b.target);

/** "Jobs > 90d · Worker > 90d": a scope in one glance. */
export function summarizeScope(scope: RetentionScopeTarget[]): string {
  if (scope.length === 0) return 'No tables';
  return [...scope]
    .sort(byTargetOrder)
    .map((s) => `${TARGET_SHORT[s.target]} > ${s.olderThan.amount}${UNIT_SHORT[s.olderThan.unit]}`)
    .join(' · ');
}

/** Rows kept in place for any reason. */
export function keptTotal(counts: RetentionProtectedCounts): number {
  return Object.values(counts).reduce<number>((sum, n) => sum + (n ?? 0), 0);
}

/** A short calendar date: "Aug 30, 2026". */
export function formatDay(value: string): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value));
}

export interface PlanSentence {
  removes: string;
  keeps: string;
  /** The newest instant any target touches, or null when nothing is in scope. */
  newest: string | null;
}

/** The plain-language lead for a plan: what goes, what stays, how recent it reaches. */
export function describePlan(survey: RetentionSurvey): PlanSentence {
  const targets = [...survey.targets].sort(byTargetOrder);
  const parts = targets
    .filter((t) => t.eligible > 0)
    .map((t) => {
      const range = t.oldest && t.newest ? ` from ${formatDay(t.oldest)} to ${formatDay(t.newest)}` : '';
      return `${formatCount(t.eligible)} ${TARGET_NOUN[t.target]}${range}`;
    });
  const kept = targets.reduce((sum, t) => sum + keptTotal(t.protected), 0);
  const newests = targets.map((t) => t.newest).filter((n): n is string => !!n).sort();
  const newest = newests.length ? newests[newests.length - 1] : null;
  return {
    removes: parts.length ? `Removes ${joinList(parts)}.` : 'Every row in scope stays.',
    keeps: `Keeps ${formatCount(kept)} rows in place.`,
    newest,
  };
}

function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** Wall time of a session in milliseconds, or null while it has no end. */
export function sessionDurationMs(session: Pick<RetentionSession, 'startedAt' | 'finishedAt'>): number | null {
  if (!session.finishedAt) return null;
  return Math.max(0, new Date(session.finishedAt).getTime() - new Date(session.startedAt).getTime());
}

/** "Jobs before Aug 30, 2026, 9:42 AM": one progress line's label. */
export function describeTargetCutoff(target: RetentionTarget, before: string): string {
  return `${TARGET_NOUN[target]} before ${formatInstant(before)}`;
}
