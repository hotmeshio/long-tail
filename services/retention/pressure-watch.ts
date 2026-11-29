import { DBA, type Types } from '@hotmeshio/hotmesh';
import type { RetentionSessionEventVerb, RetentionTarget } from '../../types/retention';

import { retentionClock } from './clock';
import { GUARDRAIL_CLEAR_MS, PRESSURE_GUARDRAILS, PRESSURE_INTERVAL_MS, RETENTION_LOG, SESSION_EVENT, SESSION_STATUS } from './constants';
import { backlogOf, evaluateGuardrails, trippedPressureGuardrail, withFailures } from './guardrails';
import { loggerRegistry } from '../../lib/logger';
import { GUARDRAIL_LIMITS } from './policy';
import type { SessionState } from './session-state';
import type { RetentionClient } from './types';

/** Reads database pressure on an interval and pauses or resumes the session through guardrails. */
export class PressureWatch {
  private baselineBacklog = 0;
  private lastReadMs = 0;
  private clearSinceMs: number | null = null;

  constructor(
    private readonly state: SessionState,
    private readonly client: RetentionClient,
    private readonly backendPid: number,
  ) {}

  async readBaseline(): Promise<void> {
    const pressure = await this.read();
    this.baselineBacklog = pressure ? backlogOf(pressure) : 0;
    this.state.guardrails = evaluateGuardrails({ pressure, baselineBacklog: this.baselineBacklog, target: null, consecutiveFailures: 0, limits: GUARDRAIL_LIMITS });
  }

  /** Forget the clear streak and read again on the next check. */
  reset(): void {
    this.clearSinceMs = null;
    this.lastReadMs = 0;
    this.state.guardrails = withFailures(this.state.guardrails, 0);
  }

  /** Re-evaluate guardrails when due. Returns the event to announce when the status changed. */
  async check(target: RetentionTarget): Promise<RetentionSessionEventVerb | null> {
    const s = this.state;
    const now = retentionClock.now();
    if (now - this.lastReadMs < PRESSURE_INTERVAL_MS) return null;
    this.lastReadMs = now;
    const pressure = await this.read();
    s.guardrails = evaluateGuardrails({ pressure, baselineBacklog: this.baselineBacklog, target, consecutiveFailures: s.consecutiveFailures, limits: GUARDRAIL_LIMITS });
    const tripped = trippedPressureGuardrail(s.guardrails);
    if (tripped) {
      this.clearSinceMs = null;
      if (s.status !== SESSION_STATUS.RUNNING) return null;
      s.pause(tripped.key);
      return SESSION_EVENT.PAUSED;
    }
    if (s.status !== SESSION_STATUS.PAUSED || !PRESSURE_GUARDRAILS.includes(s.pauseReason as any)) return null;
    if (this.clearSinceMs === null) {
      this.clearSinceMs = now;
      return null;
    }
    if (now - this.clearSinceMs < GUARDRAIL_CLEAR_MS) return null;
    this.reset();
    s.resume();
    return SESSION_EVENT.RESUMED;
  }

  private async read(): Promise<Types.RetentionPressure | null> {
    try {
      return await DBA.readRetentionPressure({ appId: this.state.plan.appId, client: this.client as any, blockerPid: this.backendPid });
    } catch (err: any) {
      loggerRegistry.warn(RETENTION_LOG.PRESSURE_UNREADABLE, { sessionId: this.state.id, error: err?.message });
      return null;
    }
  }
}
