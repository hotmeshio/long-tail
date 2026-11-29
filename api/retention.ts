import * as retention from '../services/retention';
import { isUuid } from '../lib/uuid';
import type {
  RetentionPlanRequest,
  RetentionScheduleRequest,
  RetentionSchedulePatch,
  RetentionSessionCommand,
  RetentionSessionKind,
  RetentionSessionRequest,
  RetentionSessionStatus,
} from '../types/retention';
import type { LTApiAuth, LTApiResult } from '../types/sdk';

/** A refused retention request as an API result; anything else is a 500. */
function retentionFailure(err: any): LTApiResult {
  if (err instanceof retention.RetentionError) return { status: err.status, error: err.message };
  return { status: 500, error: err?.message ?? 'retention request failed' };
}

async function attempt(status: number, work: () => Promise<unknown>): Promise<LTApiResult> {
  try {
    return { status, data: await work() };
  } catch (err) {
    return retentionFailure(err);
  }
}

const notFound = (kind: string, id: string): LTApiResult => ({ status: 404, error: `${kind} ${id} not found` });
const actorOf = (auth: LTApiAuth) => ({ userId: auth.userId });

/** @returns `{ status: 200, data: RetentionPolicy }` */
export function getRetentionPolicy(): Promise<LTApiResult> {
  return attempt(200, () => retention.getPolicy());
}

/** Sizes and oldest ages for an app, the active session, and schedule counts. */
export function getRetentionOverview(appId?: string): Promise<LTApiResult> {
  return attempt(200, () => retention.getOverview(appId));
}

/**
 * Dry run: survey the requested scope, rehearse a rolled-back batch per
 * target, and return a signed plan with its confirmation phrase.
 */
export function createRetentionPlan(input: RetentionPlanRequest, auth: LTApiAuth): Promise<LTApiResult> {
  return attempt(200, () => retention.createPlan(input, actorOf(auth)));
}

/**
 * Start a session from a signed plan. 422 when the phrase differs, 410 when
 * the plan expired, 409 when another session is active or the plan already ran.
 *
 * @returns `{ status: 202, data: { session } }`
 */
export function startRetentionSession(input: RetentionSessionRequest, auth: LTApiAuth): Promise<LTApiResult> {
  return attempt(202, async () => ({ session: await retention.startSession(input, actorOf(auth)) }));
}

export interface SessionListInput {
  status?: string;
  kind?: string;
  scheduleId?: string;
  limit?: string | number;
  offset?: string | number;
}

/** @returns `{ status: 200, data: RetentionSessionsResponse }` */
export function listRetentionSessions(input: SessionListInput): Promise<LTApiResult> {
  return attempt(200, () => retention.listSessions({
    status: (input.status || undefined) as RetentionSessionStatus | undefined,
    kind: (input.kind || undefined) as RetentionSessionKind | undefined,
    scheduleId: input.scheduleId || undefined,
    limit: input.limit === undefined || input.limit === '' ? undefined : Number(input.limit),
    offset: input.offset === undefined || input.offset === '' ? undefined : Number(input.offset),
  }));
}

/** @returns `{ status: 200, data: { session } }` */
export async function getRetentionSession(id: string): Promise<LTApiResult> {
  if (!isUuid(id)) return notFound('session', id);
  return attempt(200, async () => ({ session: await retention.getSession(id) }));
}

/**
 * Pause, resume or cancel. Takes effect after the current batch; resume on
 * an interrupted session continues it from where it stopped.
 */
export async function commandRetentionSession(id: string, command: RetentionSessionCommand, auth: LTApiAuth): Promise<LTApiResult> {
  if (!retention.isSessionCommand(command)) return { status: 400, error: 'command is pause, resume or cancel' };
  if (!isUuid(id)) return notFound('session', id);
  return attempt(200, async () => ({ session: await retention.commandSession(id, command, actorOf(auth)) }));
}

/** @returns `{ status: 200, data: RetentionSchedulesResponse }` */
export function listRetentionSchedules(): Promise<LTApiResult> {
  return attempt(200, async () => ({ schedules: await retention.listSchedules() }));
}

/** @returns `{ status: 200, data: RetentionSchedulePreview }` */
export async function previewRetentionSchedule(input: RetentionScheduleRequest): Promise<LTApiResult> {
  if (input?.sessionId && !isUuid(input.sessionId)) return notFound('session', input.sessionId);
  return attempt(200, () => retention.previewSchedule(input ?? ({} as RetentionScheduleRequest)));
}

/** @returns `{ status: 201, data: { schedule } }` */
export async function createRetentionSchedule(input: RetentionScheduleRequest, auth: LTApiAuth): Promise<LTApiResult> {
  if (input?.sessionId && !isUuid(input.sessionId)) return notFound('session', input.sessionId);
  return attempt(201, async () => ({ schedule: await retention.createSchedule(input ?? ({} as RetentionScheduleRequest), actorOf(auth)) }));
}

/** @returns `{ status: 200, data: { schedule } }` */
export async function updateRetentionSchedule(id: string, patch: RetentionSchedulePatch, auth: LTApiAuth): Promise<LTApiResult> {
  if (!isUuid(id)) return notFound('schedule', id);
  return attempt(200, async () => ({ schedule: await retention.updateSchedule(id, patch ?? {}, actorOf(auth)) }));
}

/** @returns `{ status: 200, data: { schedule } }` */
export async function deleteRetentionSchedule(id: string, auth: LTApiAuth): Promise<LTApiResult> {
  if (!isUuid(id)) return notFound('schedule', id);
  return attempt(200, async () => ({ schedule: await retention.deleteSchedule(id, actorOf(auth)) }));
}

/** Fire a schedule now. @returns `{ status: 202, data: { session } }` */
export async function runRetentionSchedule(id: string, auth: LTApiAuth): Promise<LTApiResult> {
  if (!isUuid(id)) return notFound('schedule', id);
  return attempt(202, async () => ({ session: await retention.runScheduleNow(id, actorOf(auth)) }));
}
