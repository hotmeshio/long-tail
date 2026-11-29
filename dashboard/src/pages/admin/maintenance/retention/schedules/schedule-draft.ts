import type {
  RetentionAgeUnit,
  RetentionPolicy,
  RetentionSchedule,
  RetentionScheduleRequest,
  RetentionScopeTarget,
  RetentionSession,
} from '../../../../../api/retention';
import { DEFAULT_CADENCE, cadenceToCron, cronToCadence, type CadenceDraft } from '../cadence';
import { defaultPacingDraft, resolvePacing, type PacingDraft } from '../PacingControls';
import { summarizeScope } from '../summary';

/** Approximate days per unit, for the client-side floor check. The server decides. */
export const UNIT_DAYS: Record<RetentionAgeUnit, number> = { hours: 1 / 24, days: 1, weeks: 7, months: 30 };

export interface ScheduleDraft {
  name: string;
  appId: string;
  scope: RetentionScopeTarget[];
  cadence: CadenceDraft;
  maxRowsPerRun: string;
  pacing: PacingDraft;
}

export function scopeAgeDays(target: RetentionScopeTarget): number {
  return target.olderThan.amount * UNIT_DAYS[target.olderThan.unit];
}

/** A floor message for one scope target, or null when its age is allowed. */
export function scopeFloorProblem(target: RetentionScopeTarget, policy: RetentionPolicy): string | null {
  const floor = policy.targets.find((t) => t.target === target.target)?.floorDays ?? 0;
  if (!Number.isFinite(target.olderThan.amount) || target.olderThan.amount <= 0) return 'Enter an age above zero.';
  return scopeAgeDays(target) < floor ? `Inside this deployment's ${floor}-day minimum. Choose ${floor} days or older.` : null;
}

export function draftFromSession(session: RetentionSession, policy: RetentionPolicy): ScheduleDraft {
  return {
    name: `${summarizeScope(session.scope)} cleanup`,
    appId: session.appId,
    scope: session.scope.map((s) => ({ ...s, olderThan: { ...s.olderThan } })),
    cadence: DEFAULT_CADENCE,
    maxRowsPerRun: String(policy.schedules.maxRowsPerRun.default),
    pacing: defaultPacingDraft(policy),
  };
}

export function draftFromSchedule(schedule: RetentionSchedule, policy: RetentionPolicy, offset: number): ScheduleDraft {
  return {
    name: schedule.name,
    appId: schedule.appId,
    scope: schedule.scope.map((s) => ({ ...s, olderThan: { ...s.olderThan } })),
    cadence: cronToCadence(schedule.cron, offset),
    maxRowsPerRun: String(schedule.maxRowsPerRun),
    pacing: {
      ...defaultPacingDraft(policy),
      targetBatchMs: String(schedule.pacing.targetBatchMs),
      maxRowsPerBatch: String(schedule.pacing.maxRowsPerBatch),
      restRatio: String(schedule.pacing.restRatio),
      maxMinutes: schedule.pacing.maxMinutes == null ? '' : String(schedule.pacing.maxMinutes),
    },
  };
}

export type ScheduleBody = Omit<RetentionScheduleRequest, 'confirm'>;

export interface DraftResult {
  body: ScheduleBody | null;
  problems: string[];
}

/** The request a draft describes, or the problems that keep it from one. */
export function draftToBody(draft: ScheduleDraft, policy: RetentionPolicy, offset: number, sessionId?: string): DraftResult {
  const problems: string[] = [];
  const { cron, error } = cadenceToCron(draft.cadence, offset);
  if (error) problems.push(error);
  const bounds = policy.schedules.maxRowsPerRun;
  const cap = Number(draft.maxRowsPerRun);
  if (!Number.isInteger(cap) || cap < bounds.min || cap > bounds.max) {
    problems.push(`Set the per-run cap from ${bounds.min.toLocaleString()} to ${bounds.max.toLocaleString()} rows.`);
  }
  const pacing = resolvePacing(draft.pacing, policy);
  if (!pacing) problems.push('A pacing value is out of range.');
  if (draft.scope.length === 0) problems.push('Include at least one table.');
  draft.scope.forEach((s) => {
    const problem = scopeFloorProblem(s, policy);
    if (problem) problems.push(`${s.target}: ${problem}`);
  });
  if (problems.length || !cron || !pacing) return { body: null, problems };
  return {
    body: {
      name: draft.name.trim() || undefined,
      appId: draft.appId,
      scope: draft.scope,
      cron,
      maxRowsPerRun: cap,
      pacing,
      ...(sessionId ? { sessionId } : {}),
    },
    problems,
  };
}
