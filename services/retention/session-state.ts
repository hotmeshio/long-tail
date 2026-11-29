import type { Types } from '@hotmeshio/hotmesh';

import { eventRegistry } from '../../lib/events';
import type {
  RetentionGuardrailState,
  RetentionPacing,
  RetentionSession,
  RetentionSessionEventVerb,
  RetentionSessionStatus,
} from '../../types/retention';

import { retentionClock } from './clock';
import {
  PROGRESS_EVENT_MS, RETENTION_EVENT_PREFIX, RETENTION_EVENT_SOURCE, SESSION_EVENT,
  SESSION_EVENT_SEGMENT, SESSION_STATUS, TARGET_STATUS,
} from './constants';
import type { PlanPayload } from './plan-token';
import { INSTANCE, type SessionTotals } from './session-store';
import type { StoredProgress, StoredTargetProgress } from './types';

const iso = (ms: number) => new Date(ms).toISOString();

/** Fresh per-target progress for a plan. */
export function initialProgress(plan: PlanPayload): StoredProgress {
  return {
    targets: plan.targets.map((t) => ({
      target: t.target, before: t.before, planned: t.eligible,
      deleted: 0, attributesDeleted: 0, batches: 0, status: TARGET_STATUS.PENDING, watermark: null,
    })),
    rate: { rowsPerSecond: 0, lastBatchMs: 0, batchSize: 0 },
    guardrails: [],
  };
}

export function publishSessionEvent(session: RetentionSession, verb: RetentionSessionEventVerb): void {
  void eventRegistry.publish({
    type: `${RETENTION_EVENT_PREFIX}.${SESSION_EVENT_SEGMENT}.${session.id}.${verb}`,
    source: RETENTION_EVENT_SOURCE,
    status: session.status,
    timestamp: session.updatedAt,
    data: session as unknown as Record<string, unknown>,
  }).catch(() => {});
}

/** The local runner's view of its session between saves. */
export class SessionState {
  status: RetentionSessionStatus = SESSION_STATUS.RUNNING;
  pauseReason: string | null = null;
  guardrails: RetentionGuardrailState[];
  error: string | null = null;
  cancelRequested = false;
  consecutiveFailures = 0;
  /** A command applied in memory, cleared on the next save. */
  applied: RetentionSession['requestedCommand'] = null;
  readonly progress: StoredTargetProgress[];
  private rate: StoredProgress['rate'];
  private readonly beganAtMs = retentionClock.now();
  private readonly rowsAtStart: number;
  private updatedAtMs = this.beganAtMs;
  private finishedAtMs: number | null = null;
  private lastProgressEventMs = 0;

  constructor(
    private readonly base: RetentionSession,
    readonly plan: PlanPayload,
    readonly pacing: RetentionPacing,
    stored: StoredProgress,
  ) {
    this.progress = stored.targets.map((t) => ({ ...t }));
    this.rate = { ...stored.rate };
    this.guardrails = stored.guardrails.map((g) => ({ ...g }));
    this.rowsAtStart = this.rowsDeleted();
  }

  get id(): string {
    return this.base.id;
  }

  private rowsDeleted(): number {
    return this.progress.reduce((n, p) => n + p.deleted + p.attributesDeleted, 0);
  }

  totals(): SessionTotals {
    return this.progress.reduce(
      (t, p) => ({ deleted: t.deleted + p.deleted, attributesDeleted: t.attributesDeleted + p.attributesDeleted, batches: t.batches + p.batches }),
      { deleted: 0, attributesDeleted: 0, batches: 0 },
    );
  }

  stored(): StoredProgress {
    return { targets: this.progress.map((p) => ({ ...p })), rate: { ...this.rate }, guardrails: this.guardrails.map((g) => ({ ...g })) };
  }

  snapshot(): RetentionSession {
    const totals = this.totals();
    const now = iso(this.updatedAtMs);
    return {
      ...this.base,
      status: this.status,
      pauseReason: this.pauseReason,
      requestedCommand: null,
      updatedAt: now,
      heartbeatAt: now,
      finishedAt: this.finishedAtMs === null ? null : iso(this.finishedAtMs),
      targets: this.progress.map(({ watermark: _w, ...p }) => ({ ...p })),
      totals: { planned: this.base.totals.planned, ...totals },
      rate: { ...this.rate },
      guardrails: this.guardrails.map((g) => ({ ...g })),
      error: this.error,
      instance: INSTANCE,
      resumable: false,
    };
  }

  pastTimeLimit(): boolean {
    return this.pacing.maxMinutes !== null && retentionClock.now() - this.beganAtMs >= this.pacing.maxMinutes * 60_000;
  }

  stopping(): boolean {
    return this.cancelRequested || this.pastTimeLimit();
  }

  recordBatch(progress: StoredTargetProgress, result: Types.RetentionBatchResult, limit: number): boolean {
    progress.deleted += result.deleted;
    progress.attributesDeleted += result.attributesDeleted;
    progress.batches++;
    progress.watermark = result.watermark ?? progress.watermark;
    const elapsed = Math.max(1, retentionClock.now() - this.beganAtMs) / 1000;
    this.rate = { rowsPerSecond: Math.round((this.rowsDeleted() - this.rowsAtStart) / elapsed), lastBatchMs: result.ms, batchSize: limit };
    this.touch();
    const due = this.updatedAtMs - this.lastProgressEventMs >= PROGRESS_EVENT_MS;
    if (due) this.lastProgressEventMs = this.updatedAtMs;
    return due;
  }

  pause(reason: string): void {
    this.status = SESSION_STATUS.PAUSED;
    this.pauseReason = reason;
    this.touch();
  }

  resume(): void {
    this.status = SESSION_STATUS.RUNNING;
    this.pauseReason = null;
    this.consecutiveFailures = 0;
    this.touch();
  }

  requestCancel(): void {
    this.cancelRequested = true;
    this.status = SESSION_STATUS.CANCELLING;
    this.pauseReason = null;
    this.touch();
  }

  finish(status: RetentionSessionStatus, error: string | null): void {
    this.status = status;
    this.error = error;
    this.pauseReason = null;
    this.finishedAtMs = retentionClock.now();
    for (const p of this.progress) {
      if (p.status === TARGET_STATUS.PENDING || p.status === TARGET_STATUS.RUNNING) p.status = TARGET_STATUS.STOPPED;
    }
    this.touch();
  }

  touch(): void {
    this.updatedAtMs = retentionClock.now();
  }

  emit(verb: RetentionSessionEventVerb): void {
    publishSessionEvent(this.snapshot(), verb);
  }
}

export const FINISH_EVENT: Partial<Record<RetentionSessionStatus, RetentionSessionEventVerb>> = {
  [SESSION_STATUS.COMPLETED]: SESSION_EVENT.COMPLETED,
  [SESSION_STATUS.CANCELLED]: SESSION_EVENT.CANCELLED,
  [SESSION_STATUS.FAILED]: SESSION_EVENT.FAILED,
  [SESSION_STATUS.INTERRUPTED]: SESSION_EVENT.INTERRUPTED,
};
