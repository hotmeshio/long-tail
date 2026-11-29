import { DBA, type Types } from '@hotmeshio/hotmesh';

import { connectDedicatedClient } from '../../lib/db';
import type { RetentionPlanTarget } from '../../types/retention';

import { BATCH_LOCK_TIMEOUT_MS, BATCH_STATEMENT_TIMEOUT_MS, RETENTION_LOCK } from './constants';
import { RetentionError } from './errors';
import type { PlanPayload } from './plan-token';
import { interruptStaleSessions } from './session-store';
import { BACKEND_PID, RELEASE_SESSION_LOCK, TRY_SESSION_LOCK } from './sql';
import { criteriaFor, floorDays } from './policy';
import type { RetentionDedicatedClient } from './types';

/** Take the session lock on a dedicated backend. 409 when another backend holds it. */
export async function lockedClient(): Promise<{ client: RetentionDedicatedClient; pid: number }> {
  const client = await connectDedicatedClient() as unknown as RetentionDedicatedClient;
  try {
    const { rows } = await client.query(TRY_SESSION_LOCK, [RETENTION_LOCK.classId, RETENTION_LOCK.objId]);
    if (rows[0]?.locked !== true) throw new RetentionError(409, 'another retention session is active; wait for it or cancel it');
    await interruptStaleSessions(client);
    const { rows: pid } = await client.query(BACKEND_PID);
    return { client, pid: Number(pid[0].pid) };
  } catch (err) {
    await client.end().catch(() => {});
    throw err;
  }
}

/** Release the session lock and end the backend. Ending it releases the lock as well. */
export async function releaseSessionLock(client: RetentionDedicatedClient): Promise<void> {
  try {
    await client.query(RELEASE_SESSION_LOCK, [RETENTION_LOCK.classId, RETENTION_LOCK.objId]);
  } catch {
    // The backend may already be gone.
  } finally {
    await client.end().catch(() => {});
  }
}

/** One batch on the session's backend, under its frozen scope, with batch timeouts. */
export function deleteBatch(
  client: RetentionDedicatedClient,
  plan: PlanPayload,
  scope: RetentionPlanTarget,
  after: Types.RetentionWatermark | null,
  limit: number,
): Promise<Types.RetentionBatchResult> {
  return DBA.deleteRetentionBatch({
    appId: plan.appId,
    client: client as any,
    criteria: criteriaFor({ target: scope.target, before: scope.before, includeDeadLettered: scope.includeDeadLettered }, plan.asOf),
    after,
    limit,
    minimumAgeDays: floorDays(scope.target),
    lockTimeoutMs: BATCH_LOCK_TIMEOUT_MS,
    statementTimeoutMs: BATCH_STATEMENT_TIMEOUT_MS,
  });
}
