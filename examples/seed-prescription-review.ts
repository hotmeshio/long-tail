/**
 * Prescription-review seed: the `prescription-verifier` role and its form.
 * The seeded run (Process 11 in seed-data.ts) stores a sample prescription
 * and parks one review, so left | right pairs render beside the document.
 */

import { createRole, updateRoleMetadata, listRolesWithDetails } from '../services/role';
import { loggerRegistry } from '../lib/logger';
import { PRESCRIPTION_ROLE, PRESCRIPTION_FORM_SCHEMA } from './workflows/prescription-review/forms';

export async function seedPrescriptionReviewRole(): Promise<void> {
  const existing = (await listRolesWithDetails()).find((r) => r.role === PRESCRIPTION_ROLE);
  let created = false;
  try {
    created = await createRole(PRESCRIPTION_ROLE);
  } catch { /* ON CONFLICT DO NOTHING */ }
  if (!created && existing?.title != null) return;
  try {
    await updateRoleMetadata(PRESCRIPTION_ROLE, {
      title: 'Prescription Verifier',
      description: 'Verifies values a model read from a signed prescription, left eye beside right.',
      ops_visible: true,
      parent_role: null,
      sla_minutes: 15,
      target_per_hour: 20,
      form_schema: PRESCRIPTION_FORM_SCHEMA,
      enforce_schema: true,
    });
    loggerRegistry.info(`[examples] prescription-review role verified (${PRESCRIPTION_ROLE})`);
  } catch (err: any) {
    loggerRegistry.warn(`[examples] failed to update prescription-review role: ${err.message}`);
  }
}
