import * as userService from '../../services/user';
import { checkInvocationRoles, InvocationError } from '../../services/workflow-invocation';
import { SYSTEM_AUTHORITY_WORKFLOWS, SYSTEM_TASK_QUEUE } from '../../services/invocation-access';
import type { LTApiResult, LTApiAuth } from '../../types/sdk';
import type { LTEscalationRecord } from '../../types/escalation';

/** Envelope keys the platform writes: the acting identity and the interceptor opt-in. */
export const PLATFORM_ENVELOPE_KEYS = { IDENTITY: 'lt', CERTIFIED: 'certified' } as const;

/** Metadata keys that name the running workflow a resolution signals. A workflow writes them for its own row. */
export const PLATFORM_METADATA_KEYS = { SIGNAL_ID: 'signal_id', SIGNAL_ROUTING: 'signal_routing' } as const;

const SYSTEM_QUEUE_REFUSAL = `Only a superadmin may name the "${SYSTEM_TASK_QUEUE}" task queue`;

/**
 * Why a caller may not store this workflow, queue, envelope and metadata on a
 * row, or null. A row's workflow_type starts on resolve, so naming one is an
 * invocation and takes the same check as invoking it directly. A signal target
 * in metadata picks the running workflow a resolution signals, so a caller
 * never supplies one.
 */
export async function refuseStoredInvocation(
  input: { workflow_type?: unknown; task_queue?: unknown; envelope?: string; metadata?: Record<string, any> },
  auth: LTApiAuth,
): Promise<LTApiResult | null> {
  const { workflow_type: workflowType, task_queue: taskQueue } = input;
  if (workflowType !== undefined && (typeof workflowType !== 'string' || !workflowType)) {
    return { status: 400, error: 'workflow_type must be a non-empty string' };
  }
  if (taskQueue !== undefined && (typeof taskQueue !== 'string' || !taskQueue)) {
    return { status: 400, error: 'task_queue must be a non-empty string' };
  }
  const platformKey = platformEnvelopeKey(input.envelope);
  if (platformKey) {
    return { status: 400, error: `envelope.${platformKey} is set by the platform and cannot be supplied` };
  }
  const signalTarget = refuseSignalTarget(input.metadata);
  if (signalTarget) return signalTarget;
  if (workflowType) {
    const denied = await refuseInvocation(workflowType, auth.userId);
    if (denied) return denied;
  }
  if (taskQueue === SYSTEM_TASK_QUEUE && !(await userService.isSuperAdmin(auth.userId))) {
    return { status: 403, error: SYSTEM_QUEUE_REFUSAL };
  }
  return null;
}

/**
 * Why resolving this row may not start its workflow, or null. The check reads
 * live grants: the creator's for a row made through the API, and the
 * resolver's too when the workflow acts with system authority. A row a
 * workflow created has no creator and re-runs as before.
 */
export async function refuseRerun(
  escalation: Pick<LTEscalationRecord, 'workflow_type' | 'task_queue' | 'created_by'>,
  auth: LTApiAuth,
): Promise<LTApiResult | null> {
  const workflowType = escalation.workflow_type;
  if (!workflowType) return null;
  if (escalation.created_by) {
    const denied = await refuseInvocation(workflowType, escalation.created_by);
    if (denied) return denied;
    if (escalation.task_queue === SYSTEM_TASK_QUEUE && !(await userService.isSuperAdmin(escalation.created_by))) {
      return { status: 403, error: SYSTEM_QUEUE_REFUSAL };
    }
  }
  if (SYSTEM_AUTHORITY_WORKFLOWS.has(workflowType)) {
    return refuseInvocation(workflowType, auth.userId);
  }
  return null;
}

async function refuseInvocation(workflowType: string, userId: string): Promise<LTApiResult | null> {
  try {
    await checkInvocationRoles(workflowType, userId);
    return null;
  } catch (err) {
    if (err instanceof InvocationError) {
      return { status: err.statusCode, error: `${err.message}: ${workflowType}` };
    }
    throw err;
  }
}

/**
 * Why a caller may not merge this metadata into a pending row, or null. A
 * patch follows the create rule: it never names a signal target.
 */
export function refuseSignalTarget(metadata: Record<string, any> | undefined): LTApiResult | null {
  const signalKey = platformMetadataKey(metadata);
  if (!signalKey) return null;
  return { status: 400, error: `metadata.${signalKey} is set by the platform and cannot be supplied` };
}

/** The signal target a caller's metadata sets, or null. */
function platformMetadataKey(metadata: Record<string, any> | undefined): string | null {
  if (!metadata || typeof metadata !== 'object') return null;
  return Object.values(PLATFORM_METADATA_KEYS).find((key) => metadata[key] !== undefined) ?? null;
}

/** The platform-owned path a caller's envelope sets, or null. Malformed JSON is the caller's parse error to report. */
function platformEnvelopeKey(envelope: string | undefined): string | null {
  if (!envelope) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(envelope);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const { [PLATFORM_ENVELOPE_KEYS.IDENTITY]: identity, metadata } = parsed as Record<string, any>;
  if (identity !== undefined) return PLATFORM_ENVELOPE_KEYS.IDENTITY;
  if (metadata && typeof metadata === 'object' && metadata[PLATFORM_ENVELOPE_KEYS.CERTIFIED] !== undefined) {
    return `metadata.${PLATFORM_ENVELOPE_KEYS.CERTIFIED}`;
  }
  return null;
}
