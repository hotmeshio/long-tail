/**
 * Prescription Review Workflow, the reference example for paired values
 * beside a document:
 *
 *   1. store the signed prescription (stagePrescription)
 *   2. extract proposed values and a score per value (extractPrescription)
 *   3. park one escalation for the `prescription-verifier` role: the
 *      prescription sits in the split pane, each measure left | right on one row
 *   4. record the verified prescription (recordPrescription)
 *
 * Invoke via the dashboard (Workflows → prescriptionReview) with:
 *   { data: { orderId: 'RX-2042' }, metadata: { source: 'dashboard' } }
 */

import { Durable } from '@hotmeshio/hotmesh';

import type { LTEnvelope } from '../../../types';
import { conditional } from '../../../services/orchestrator/condition';
import * as activities from './activities';
import { PRESCRIPTION_ROLE, PRESCRIPTION_SCHEMA_VERSION, type PrescriptionReviewV1 } from './forms';

type ActivitiesType = typeof activities;

export async function prescriptionReview(envelope: LTEnvelope): Promise<any> {
  const orderId = String(envelope.data?.orderId ?? 'RX-2001');
  const { stagePrescription, extractPrescription, recordPrescription } = Durable.workflow.proxyActivities<ActivitiesType>({
    activities,
    retry: { maximumAttempts: 3 },
  });

  const files = await stagePrescription(orderId);
  const extraction = await extractPrescription(orderId);

  const ctx = Durable.workflow.workflowInfo();
  const review = await conditional<PrescriptionReviewV1>(`prescription-review-${ctx.workflowId}`, {
    role: PRESCRIPTION_ROLE,
    type: 'prescription',
    subtype: 'eyeglass',
    priority: 2,
    description: `Prescription — ${orderId}`,
    workflowType: 'prescriptionReview',
    metadata: { orderId },
    envelope: {
      formDefaults: extraction.values,
      confidence: extraction.confidence,
    },
    files,
    schemaVersion: PRESCRIPTION_SCHEMA_VERSION,
  });

  if (!review) {
    return { type: 'return' as const, data: { orderId, cancelled: review === null, expired: review === false } };
  }

  const result = await recordPrescription(review);
  return { type: 'return' as const, data: { orderId, ...result } };
}
