import { getPool } from '../../lib/db';
import { escalationEventData } from '../../lib/events/escalation-wire';
import { isUuid } from '../../lib/uuid';
import { ESCALATION_READING_KEYS, type LTReleaseReading } from '../../types/escalation';
import { ensureEscalationCompatView } from './client';
import { publishEscalationChange } from './crud';
import { toEscalationRecord } from './map';
import type { LTEscalationRecord } from '../../types';

/**
 * The release the SDK makes, with the reading merged into metadata in the
 * same statement: only the live assignee's claim on a pending row is given
 * back. $1=id $2=assignee $3=metadata patch
 */
export const RELEASE_WITH_READING = `\
WITH target AS MATERIALIZED (
  SELECT id FROM public.hmsh_escalations
  WHERE id = $1 AND status = 'pending' AND assigned_to = $2
  FOR UPDATE
)
UPDATE public.hmsh_escalations e
SET assigned_to      = NULL,
    assigned_until   = NULL,
    claimed_at       = NULL,
    claim_expires_at = NULL,
    metadata         = COALESCE(e.metadata, '{}'::jsonb) || $3::jsonb,
    updated_at       = NOW()
FROM target WHERE e.id = target.id
RETURNING e.*
`;

/** Release the caller's claim and keep what they read on the row; null when they hold no claim on it. */
export async function releaseWithReading(
  id: string,
  userId: string,
  reading: LTReleaseReading,
  opts?: { quiet?: boolean },
): Promise<LTEscalationRecord | null> {
  if (!isUuid(id)) return null;
  await ensureEscalationCompatView();
  const stamped: LTReleaseReading = { ...reading, by: userId, at: new Date().toISOString() };
  const { rows } = await getPool().query(RELEASE_WITH_READING, [
    id, userId, JSON.stringify({ [ESCALATION_READING_KEYS.READING]: stamped }),
  ]);
  if (rows.length === 0) return null;
  const released = toEscalationRecord(rows[0]);
  if (!opts?.quiet) {
    publishEscalationChange({
      type: 'escalation.released',
      source: 'service',
      workflowId: released.workflow_id || '',
      workflowName: released.workflow_type || '',
      taskQueue: released.task_queue || '',
      escalationId: released.id,
      role: released.role,
      status: 'released',
      data: escalationEventData(released, { released_by: userId }),
    });
  }
  return released;
}
