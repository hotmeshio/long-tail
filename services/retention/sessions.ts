import { loggerRegistry } from '../../lib/logger';
import { isUuid } from '../../lib/uuid';
import type {
  RetentionSession,
  RetentionSessionCommand,
  RetentionSessionRequest,
  RetentionSessionsQuery,
  RetentionSessionsResponse,
} from '../../types/retention';

import { RETENTION_LOG, SESSION_COMMAND, SESSION_EVENT, SESSION_KIND, SESSION_STATUS } from './constants';
import { RetentionError } from './errors';
import { confirmMatches, confirmPhrase, verifyPlan, type PlanPayload } from './plan-token';
import { assertFloor, resolvePacing } from './policy';
import { RetentionRunner, localRunner } from './runner';
import { recordScheduleOutcome } from './schedule-outcome';
import {
  getActiveSession, getSessionRow, interruptStaleSessions, listSessionRows, requestCommand, rowToSession,
} from './session-store';
import { publishSessionEvent } from './session-state';
import type { RetentionActor } from './types';

const COMMANDS = Object.values(SESSION_COMMAND) as RetentionSessionCommand[];

export function isSessionCommand(value: unknown): value is RetentionSessionCommand {
  return typeof value === 'string' && (COMMANDS as string[]).includes(value);
}

/** Mark sessions whose runner is gone as interrupted, and say so on the event bus. */
export async function settleInterrupted(): Promise<void> {
  const settled = await interruptStaleSessions();
  if (!settled.length) return;
  loggerRegistry.warn(RETENTION_LOG.SESSIONS_INTERRUPTED, { sessions: settled.map((s) => s.id) });
  for (const session of settled) publishSessionEvent(session, SESSION_EVENT.INTERRUPTED);
}

/** The schedule bookkeeping a finished session needs, if it came from a schedule. */
export function finishHook(scheduleId: string | null) {
  return scheduleId ? (session: RetentionSession) => recordScheduleOutcome(scheduleId, session) : undefined;
}

/**
 * Start a signed plan after the operator typed its confirmation phrase.
 * Floors are checked again against the current time.
 */
export async function startSession(request: RetentionSessionRequest, actor: RetentionActor): Promise<RetentionSession> {
  // 1. Verify the plan and the confirmation
  const now = new Date();
  const plan = verifyPlan(request?.token, now);
  const phrase = confirmPhrase(plan.totalEligible, plan.appId);
  if (!confirmMatches(request.confirm, phrase)) {
    throw new RetentionError(422, `type "${phrase}" to start plan ${plan.id}`);
  }
  if (plan.totalEligible === 0) throw new RetentionError(422, `plan ${plan.id} has no rows in scope`);
  for (const target of plan.targets) assertFloor(target.target, target.before, now);
  const pacing = resolvePacing(request.pacing);

  // 2. One session at a time, one session per plan
  try {
    return await RetentionRunner.start({ plan, pacing, kind: SESSION_KIND.MANUAL, scheduleId: null, startedBy: actor.userId });
  } catch (err: any) {
    if (err instanceof RetentionError) {
      loggerRegistry.warn(RETENTION_LOG.PLAN_REFUSED, { planId: plan.id, by: actor.userId, reason: err.message });
    }
    throw err;
  }
}

export async function listSessions(query: RetentionSessionsQuery): Promise<RetentionSessionsResponse> {
  if (query.scheduleId && !isUuid(query.scheduleId)) throw new RetentionError(400, 'scheduleId is a schedule id');
  await settleInterrupted();
  const [page, active] = await Promise.all([listSessionRows(query), getActiveSession()]);
  return { ...page, active };
}

export async function getSession(id: string): Promise<RetentionSession> {
  await settleInterrupted();
  const row = await getSessionRow(id);
  if (!row) throw new RetentionError(404, `session ${id} not found`);
  return rowToSession(row);
}

/** Continue an interrupted session; its frozen cutoffs must still sit outside the floors. */
async function resumeInterrupted(row: any, actor: RetentionActor): Promise<RetentionSession> {
  const plan = row.plan as PlanPayload;
  const now = new Date();
  for (const target of plan.targets) assertFloor(target.target, target.before, now);
  loggerRegistry.info(RETENTION_LOG.SESSION_COMMAND, { sessionId: row.id, command: SESSION_COMMAND.RESUME, by: actor.userId });
  return RetentionRunner.resume(row.id, finishHook(row.schedule_id ?? null));
}

/**
 * Pause, resume or cancel. Commands on an active session take effect after
 * the current batch; resume on an interrupted session takes it over here.
 */
export async function commandSession(id: string, command: RetentionSessionCommand, actor: RetentionActor): Promise<RetentionSession> {
  await settleInterrupted();
  const row = await getSessionRow(id);
  if (!row) throw new RetentionError(404, `session ${id} not found`);
  if (command === SESSION_COMMAND.RESUME && row.status === SESSION_STATUS.INTERRUPTED) {
    return resumeInterrupted(row, actor);
  }
  const session = await requestCommand(id, command);
  if (!session) throw new RetentionError(409, `session ${id} is ${row.status}; ${command} does not apply`);
  loggerRegistry.info(RETENTION_LOG.SESSION_COMMAND, { sessionId: id, command, by: actor.userId });
  const runner = localRunner();
  if (runner?.id === id) runner.nudge();
  return session;
}

/** Leave this process's session interrupted, ready to resume, before shutdown. */
export async function interruptLocalSession(): Promise<void> {
  await localRunner()?.interrupt();
}
