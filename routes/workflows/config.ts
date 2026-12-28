import { Router } from '../../lib/http';
import { InvocationError } from '../../services/workflow-invocation';
import { assertMayConfigureWorkflow } from '../../services/config/authority';

import * as api from '../../api/workflows';
import { requireAdmin } from '../../modules/auth';

const router = Router();

// ── Workflow configuration ────────────────────────────────────────────────────

/**
 * GET /api/workflows/config
 * List all workflow configurations.
 */
router.get('/config', async (_req, res) => {
  const result = await api.listWorkflowConfigs();
  res.status(result.status).json(result.data ?? { error: result.error });
});

/**
 * GET /api/workflows/:type/config
 * Get a single workflow configuration.
 */
router.get('/:type/config', async (req, res) => {
  const result = await api.getWorkflowConfig({ type: req.params.type });
  res.status(result.status).json(result.data ?? { error: result.error });
});

/**
 * GET /api/workflows/:type/input-lookups
 * Resolve the versioned knowledge lookups pinned on a workflow config.
 * Open to any caller the invoke gate admits for that workflow.
 */
router.get('/:type/input-lookups', async (req, res) => {
  const result = await api.getWorkflowInputLookups(
    { type: req.params.type },
    { userId: req.auth?.userId ?? '', role: req.auth?.role, scopes: req.auth?.scopes },
  );
  res.status(result.status).json(result.data ?? { error: result.error });
});

/**
 * PUT /api/workflows/:type/config
 * Create or replace a workflow configuration.
 * Requires admin or superadmin role.
 */
router.put('/:type/config', requireAdmin, async (req, res) => {
  // A config is a standing invocation, so it may not exceed the caller.
  try {
    await assertMayConfigureWorkflow(req.auth!.userId, {
      workflow_type: req.params.type as string,
      task_queue: req.body.task_queue,
      execute_as: req.body.execute_as,
      envelope_schema: req.body.envelope_schema,
    });
  } catch (err: any) {
    if (!(err instanceof InvocationError)) throw err;
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const result = await api.upsertWorkflowConfig({
    type: req.params.type as string,
    invocable: req.body.invocable,
    certified: req.body.certified,
    task_queue: req.body.task_queue,
    default_role: req.body.default_role,
    description: req.body.description,
    execute_as: req.body.execute_as,
    roles: req.body.roles,
    invocation_roles: req.body.invocation_roles,
    consumes: req.body.consumes,
    tool_tags: req.body.tool_tags,
    envelope_schema: req.body.envelope_schema,
    input_schema: req.body.input_schema,
    icon: req.body.icon,
    input_lookups: req.body.input_lookups,
    resolver_schema: req.body.resolver_schema,
    cron_schedule: req.body.cron_schedule,
  });
  res.status(result.status).json(result.data ?? { error: result.error });
});

/**
 * DELETE /api/workflows/:type/config
 * Delete a workflow configuration and all sub-entities (cascade).
 * Requires admin or superadmin role.
 */
router.delete('/:type/config', requireAdmin, async (req, res) => {
  const result = await api.deleteWorkflowConfig({ type: req.params.type as string });
  res.status(result.status).json(result.data ?? { error: result.error });
});

export default router;
