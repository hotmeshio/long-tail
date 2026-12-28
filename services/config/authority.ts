/**
 * Who may write a workflow config. A config is a standing invocation: its
 * schedule starts the workflow on its queue, with its envelope, as its
 * execute_as. Whoever writes one must be able to start that run themselves.
 */
import { assertMayActAs, InvocationError } from '../workflow-invocation';
import { SYSTEM_AUTHORITY_WORKFLOWS, SYSTEM_TASK_QUEUE } from '../invocation-access';
import { isSuperAdmin } from '../user';

/** The envelope key that carries the acting identity. The platform fills it from execute_as. */
const ENVELOPE_IDENTITY_KEY = 'lt';

/** Refuse a workflow config the caller could not run themselves. */
export async function assertMayConfigureWorkflow(
  callerId: string,
  input: {
    workflow_type: string;
    task_queue?: string | null;
    execute_as?: string | null;
    envelope_schema?: Record<string, unknown> | null;
  },
): Promise<void> {
  if (await isSuperAdmin(callerId)) return;
  if (SYSTEM_AUTHORITY_WORKFLOWS.has(input.workflow_type)) {
    throw new InvocationError(`"${input.workflow_type}" acts with system authority; only a superadmin may configure it`, 403);
  }
  if (input.task_queue === SYSTEM_TASK_QUEUE) {
    throw new InvocationError(`Only a superadmin may configure a workflow on the "${SYSTEM_TASK_QUEUE}" task queue`, 403);
  }
  if (input.envelope_schema?.[ENVELOPE_IDENTITY_KEY] !== undefined) {
    throw new InvocationError(`envelope_schema.${ENVELOPE_IDENTITY_KEY} is set by the platform; name the identity with execute_as`, 400);
  }
  if (input.execute_as) await assertMayActAs(callerId, input.execute_as);
}
