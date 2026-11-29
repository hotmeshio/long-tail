import { randomUUID } from 'crypto';
import type { Types } from '@hotmeshio/hotmesh';

import { loggerRegistry } from '../../lib/logger';
import type { RetentionPacing, RetentionSession, RetentionSessionCommand, RetentionSessionKind } from '../../types/retention';

import { retentionClock } from './clock';
import {
  COMMAND_TICK_MS, HEARTBEAT_MS, MAX_CONSECUTIVE_FAILURES,
  PAUSE_REASON_OPERATOR, RETENTION_LOG, RETRYABLE_PG_CODES, SESSION_COMMAND, SESSION_EVENT,
  SESSION_STATUS, TARGET_STATUS, GUARDRAIL,
} from './constants';
import { RetentionError } from './errors';
import { withFailures } from './guardrails';
import { attributesPerJob, budgetCap, halveBatch, initialBatch, nextBatchSize, restMs } from './pacing';
import type { PlanPayload } from './plan-token';
import { carriesAttributes } from './policy';
import { PressureWatch } from './pressure-watch';
import { finishSession, insertSession, readCommand, rowToSession, saveSession, takeOverSession } from './session-store';
import { FINISH_EVENT, SessionState, initialProgress } from './session-state';
import { deleteBatch, lockedClient, releaseSessionLock } from './session-backend';
import type { RetentionDedicatedClient, StoredProgress, StoredTargetProgress } from './types';

export interface StartOptions {
  plan: PlanPayload;
  pacing: RetentionPacing;
  kind: RetentionSessionKind;
  scheduleId: string | null;
  startedBy: string;
  onFinish?: (session: RetentionSession) => Promise<void>;
}

const isRetryable = (err: any): boolean => (RETRYABLE_PG_CODES as readonly string[]).includes(err?.code);

let local: RetentionRunner | null = null;

/** The session this process is running, if any. */
export function localRunner(): RetentionRunner | null {
  return local;
}

/** One deletion session: paced batches, oldest first, stopping at each target's planned count. */
export class RetentionRunner {
  private readonly pressure: PressureWatch;
  private wake: (() => void) | null = null;
  private lastSaveMs = retentionClock.now();
  private shuttingDown = false;
  private connectionLost = false;
  private done: Promise<void> = Promise.resolve();

  private constructor(
    private readonly state: SessionState,
    private readonly client: RetentionDedicatedClient,
    pid: number,
    private readonly onFinish?: (session: RetentionSession) => Promise<void>,
  ) {
    this.pressure = new PressureWatch(state, client, pid);
    const lost = () => {
      this.connectionLost = true;
      this.nudge();
    };
    client.on?.('error', lost);
    client.on?.('end', lost);
  }

  /** The backend is gone, and with it the lock: stop without touching the row. */
  private get halted(): boolean {
    return this.shuttingDown || this.connectionLost;
  }

  get id(): string {
    return this.state.id;
  }

  /** Take the lock, claim the session row, and begin walking; release the lock if any step fails. */
  private static async launch(
    claim: (client: RetentionDedicatedClient) => Promise<SessionState>,
    verb: typeof SESSION_EVENT.STARTED | typeof SESSION_EVENT.RESUMED,
    onFinish?: (session: RetentionSession) => Promise<void>,
  ): Promise<RetentionSession> {
    const { client, pid } = await lockedClient();
    try {
      return await new RetentionRunner(await claim(client), client, pid, onFinish).begin(verb);
    } catch (err) {
      await releaseSessionLock(client);
      throw err;
    }
  }

  /** Start a new session for a plan. */
  static start(options: StartOptions): Promise<RetentionSession> {
    return RetentionRunner.launch(async (client) => {
      const progress = initialProgress(options.plan);
      const row = await insertSession({
        id: randomUUID(), kind: options.kind, scheduleId: options.scheduleId, plan: options.plan,
        status: SESSION_STATUS.RUNNING, pauseReason: null, pacing: options.pacing, progress, startedBy: options.startedBy,
      }, client);
      return new SessionState(row, options.plan, options.pacing, progress);
    }, SESSION_EVENT.STARTED, options.onFinish);
  }

  /** Continue an interrupted session from its saved position, under the same plan and caps. */
  static resume(id: string, onFinish?: (session: RetentionSession) => Promise<void>): Promise<RetentionSession> {
    return RetentionRunner.launch(async (client) => {
      const row = await takeOverSession(client, id);
      if (!row) throw new RetentionError(409, `session ${id} is not interrupted`);
      loggerRegistry.info(RETENTION_LOG.SESSION_RESUMED, { sessionId: id });
      return new SessionState(rowToSession(row), row.plan as PlanPayload, row.pacing, row.progress as StoredProgress);
    }, SESSION_EVENT.RESUMED, onFinish);
  }

  private async begin(verb: typeof SESSION_EVENT.STARTED | typeof SESSION_EVENT.RESUMED): Promise<RetentionSession> {
    await this.pressure.readBaseline();
    local = this;
    const s = this.state;
    loggerRegistry.info(RETENTION_LOG.SESSION_STARTED, { sessionId: s.id, planId: s.plan.id, appId: s.plan.appId, pacing: s.pacing });
    s.emit(verb);
    this.done = this.walk();
    return s.snapshot();
  }

  /** Cut a rest or pause short so a newly requested command is read now. */
  nudge(): void {
    this.wake?.();
  }

  /** Stop at the next safe point and leave the session interrupted, ready to resume. */
  async interrupt(): Promise<void> {
    this.shuttingDown = true;
    this.nudge();
    await this.done;
  }

  private async walk(): Promise<void> {
    const s = this.state;
    try {
      for (const progress of s.progress) {
        if (progress.status === TARGET_STATUS.DONE || progress.status === TARGET_STATUS.CAPPED) continue;
        if (s.stopping() || this.halted) break;
        await this.walkTarget(progress);
      }
      if (this.connectionLost) return this.abandon(null);
      const status = this.shuttingDown ? SESSION_STATUS.INTERRUPTED : s.cancelRequested ? SESSION_STATUS.CANCELLED : SESSION_STATUS.COMPLETED;
      await this.finish(status, null);
    } catch (err: any) {
      if (this.connectionLost) return this.abandon(err);
      await this.finish(SESSION_STATUS.FAILED, err?.message ?? String(err));
    } finally {
      if (local === this) local = null;
      await releaseSessionLock(this.client);
    }
  }

  private async walkTarget(progress: StoredTargetProgress): Promise<void> {
    const { plan, pacing } = this.state;
    const scope = plan.targets.find((t) => t.target === progress.target)!;
    progress.status = TARGET_STATUS.RUNNING;
    let cap = budgetCap(progress.target, pacing, attributesPerJob(progress.deleted, progress.attributesDeleted));
    let size = initialBatch(progress.target, cap);
    for (;;) {
      if (!(await this.gate(progress))) return;
      const remaining = progress.planned - progress.deleted;
      if (remaining <= 0) {
        progress.status = TARGET_STATUS.CAPPED;
        return;
      }
      const limit = Math.min(size, cap, remaining);
      let result: Types.RetentionBatchResult;
      try {
        result = await deleteBatch(this.client, plan, scope, progress.watermark, limit);
      } catch (err: any) {
        if (!isRetryable(err)) throw err;
        size = halveBatch(limit);
        this.state.consecutiveFailures++;
        loggerRegistry.warn(RETENTION_LOG.BATCH_RETRY, { sessionId: this.id, target: progress.target, code: err.code, nextSize: size });
        await this.idle(pacing.targetBatchMs);
        continue;
      }
      this.state.consecutiveFailures = 0;
      const due = this.state.recordBatch(progress, result, limit);
      if (carriesAttributes(progress.target)) cap = budgetCap(progress.target, pacing, attributesPerJob(progress.deleted, progress.attributesDeleted));
      size = nextBatchSize(limit, result.ms, pacing.targetBatchMs, cap);
      if (result.done || !result.watermark) progress.status = TARGET_STATUS.DONE;
      await this.save();
      if (due) this.state.emit(SESSION_EVENT.PROGRESS);
      if (progress.status === TARGET_STATUS.DONE) return;
      await this.idle(restMs(result.ms, pacing));
    }
  }

  /** Wait out pauses and guardrails. False when the session should stop. */
  private async gate(progress: StoredTargetProgress): Promise<boolean> {
    const s = this.state;
    for (;;) {
      if (s.stopping() || this.halted) {
        progress.status = TARGET_STATUS.STOPPED;
        return false;
      }
      const verb = await this.pressure.check(progress.target);
      if (s.status === SESSION_STATUS.RUNNING && s.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        s.guardrails = withFailures(s.guardrails, s.consecutiveFailures);
        s.pause(GUARDRAIL.ERRORS);
        await this.announce(SESSION_EVENT.PAUSED);
      } else if (verb) {
        await this.announce(verb);
      }
      if (s.status !== SESSION_STATUS.PAUSED) return true;
      await this.idle(COMMAND_TICK_MS);
    }
  }

  /** Apply an operator command read from the session row. */
  private async apply(command: RetentionSessionCommand): Promise<void> {
    const s = this.state;
    loggerRegistry.info(RETENTION_LOG.SESSION_COMMAND, { sessionId: s.id, command });
    s.applied = command;
    if (command === SESSION_COMMAND.CANCEL) {
      s.requestCancel();
      await this.save();
      s.emit(SESSION_EVENT.PROGRESS);
    } else if (command === SESSION_COMMAND.PAUSE) {
      if (s.status === SESSION_STATUS.RUNNING) s.pause(PAUSE_REASON_OPERATOR);
      else s.pauseReason = PAUSE_REASON_OPERATOR;
      await this.announce(SESSION_EVENT.PAUSED);
    } else if (s.status === SESSION_STATUS.PAUSED) {
      this.pressure.reset();
      s.resume();
      await this.announce(SESSION_EVENT.RESUMED);
    } else {
      await this.save();
    }
  }

  private async announce(verb: (typeof SESSION_EVENT)[keyof typeof SESSION_EVENT]): Promise<void> {
    if (verb === SESSION_EVENT.PAUSED) loggerRegistry.info(RETENTION_LOG.SESSION_PAUSED, { sessionId: this.id, reason: this.state.pauseReason });
    await this.save();
    this.state.emit(verb);
  }

  /** Persist progress and heartbeat; apply any command that arrived. */
  private async save(): Promise<void> {
    const s = this.state;
    const applied = s.applied;
    s.applied = null;
    this.lastSaveMs = retentionClock.now();
    try {
      const saved = await saveSession(this.client, s.id, { status: s.status, pauseReason: s.pauseReason, progress: s.stored(), totals: s.totals(), applied });
      if (!saved.active) throw new RetentionError(409, `session ${s.id} left the active set`);
      if (saved.command && saved.command !== applied) await this.apply(saved.command);
    } catch (err: any) {
      if (err instanceof RetentionError) throw err;
      loggerRegistry.warn(RETENTION_LOG.SAVE_FAILED, { sessionId: s.id, error: err?.message });
    }
  }

  /** Rest in short slices, reading commands and saving a heartbeat as time passes. */
  private async idle(ms: number): Promise<void> {
    let left = ms;
    while (left > 0 && !this.halted) {
      const slice = Math.min(COMMAND_TICK_MS, left);
      await this.sleep(slice);
      left -= slice;
      const command = await readCommand(this.client, this.id).catch(() => null);
      if (command) {
        await this.apply(command);
        if (this.state.stopping() || this.state.status === SESSION_STATUS.PAUSED) return;
      } else if (retentionClock.now() - this.lastSaveMs >= HEARTBEAT_MS) {
        await this.save();
      }
    }
  }

  /** Leave the row as it stands; a stale heartbeat with a free lock marks it interrupted. */
  private abandon(err: any): void {
    loggerRegistry.warn(RETENTION_LOG.CONNECTION_LOST, { sessionId: this.id, error: err?.message ?? null });
  }
  private async finish(status: (typeof SESSION_STATUS)[keyof typeof SESSION_STATUS], error: string | null): Promise<void> {
    const s = this.state;
    s.finish(status, error);
    const log = status === SESSION_STATUS.FAILED ? RETENTION_LOG.SESSION_FAILED : RETENTION_LOG.SESSION_FINISHED;
    loggerRegistry.info(log, { sessionId: s.id, status, error, totals: s.totals() });
    const saved = await finishSession(this.client, s.id, { status, error, progress: s.stored(), totals: s.totals() }).catch((err) => {
      loggerRegistry.warn(RETENTION_LOG.SAVE_FAILED, { sessionId: s.id, error: err?.message });
      return null;
    });
    const session = saved ?? s.snapshot();
    const verb = FINISH_EVENT[status];
    if (verb) s.emit(verb);
    await this.onFinish?.(session).catch(() => {});
  }

  private async sleep(ms: number): Promise<void> {
    let woken!: () => void;
    const wake = new Promise<void>((resolve) => { woken = resolve; });
    this.wake = woken;
    await Promise.race([retentionClock.sleep(ms), wake]);
    this.wake = null;
  }
}
