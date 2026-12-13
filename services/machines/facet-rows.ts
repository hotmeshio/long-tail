/**
 * A machine change brings its pending rows' facets up to date inside the
 * registry's own transaction (056_machine_facets.sql). This tells the screens
 * those rows changed, once the change has committed.
 */

import { escalationEventData } from '../../lib/events/escalation-wire';
import type { LineDef } from '../../lib/machines/line';
import { getPool } from '../../lib/db';
import { publishEscalationChange } from '../escalation/crud';

/** A machine holds few pending rows; this bounds the read if one holds many. */
const ROWS_ANNOUNCED = 500;

const PENDING_FOR_MACHINE = `
  SELECT * FROM public.lt_escalations
  WHERE status = 'pending' AND metadata @> $1::jsonb
    AND COALESCE(metadata->>'fleetId', metadata->>'lineId') = $2
  LIMIT ${ROWS_ANNOUNCED}`;

/** Publish `escalation.updated` for the machine's pending rows when its fleet stamps facets on them. */
export async function announceFacetRows(line: LineDef, machineId: string): Promise<number> {
  if (!line.facets?.length) return 0;
  const { rows } = await getPool().query(PENDING_FOR_MACHINE, [JSON.stringify({ siteId: line.siteId, machineId }), line.lineId]);
  for (const row of rows) {
    void publishEscalationChange({
      type: 'escalation.updated',
      source: 'service',
      workflowId: row.workflow_id || '',
      workflowName: row.workflow_type || '',
      taskQueue: row.task_queue || '',
      escalationId: row.id,
      role: row.role,
      status: 'pending',
      data: escalationEventData(row),
    });
  }
  return rows.length;
}
