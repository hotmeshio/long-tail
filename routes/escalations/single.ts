import { Router } from '../../lib/http';

import * as api from '../../api/escalations';
import { effectiveWorkAuth } from './acting';

export function registerSingleRoutes(router: Router): void {
  /**
   * PATCH /api/escalations/:id/escalate
   * Reassign an escalation to a different role.
   * Body: { targetRole: string }
   */
  router.patch('/:id/escalate', async (req, res) => {
    const result = await api.escalateToRole(
      { id: req.params.id, targetRole: req.body?.targetRole },
      req.auth!,
    );
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  /**
   * GET /api/escalations/by-workflow/:workflowId
   * List escalations linked to a specific workflow.
   */
  router.get('/by-workflow/:workflowId', async (req, res) => {
    const result = await api.getEscalationsByWorkflowId({
      workflowId: req.params.workflowId,
    }, req.auth);
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  // -- Parameterized routes (must come after literal paths) --

  /**
   * GET /api/escalations/:id/lookups
   * Resolve the escalation's versioned knowledge lookups. The refs on the row
   * are the grant: readers of the escalation may fetch exactly the pinned
   * editions it names.
   */
  router.get('/:id/lookups', async (req, res) => {
    const result = await api.getEscalationLookups(
      { id: req.params.id },
      req.auth!,
    );
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  /**
   * GET /api/escalations/:id/files
   * Sign the escalation's stored files. The refs on the row are the grant:
   * readers of the escalation receive time-limited links to exactly the
   * files it names.
   */
  router.get('/:id/files', async (req, res) => {
    const result = await api.getEscalationFiles(
      { id: req.params.id },
      req.auth!,
    );
    res.set('Cache-Control', 'no-store');
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  /**
   * GET /api/escalations/:id
   * Get a single escalation by ID.
   * RBAC: superadmin sees all; others must hold the escalation's role.
   */
  router.get('/:id', async (req, res) => {
    const result = await api.getEscalation(
      { id: req.params.id },
      req.auth!,
    );
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  /**
   * POST /api/escalations/:id/claim
   * Claim an escalation. The actor is the auth token's user — or the badged
   * person when an X-LT-Acting-Token grant rides the request.
   * Body: { durationMinutes?: number, assignee?: string, metadata?: object }
   */
  router.post('/:id/claim', async (req, res) => {
    const auth = await effectiveWorkAuth(req, res);
    if (!auth) return;
    const result = await api.claimEscalation(
      {
        id: req.params.id,
        durationMinutes: req.body?.durationMinutes,
        assignee: req.body?.assignee,
        metadata: req.body?.metadata,
        provisionIfAbsent: req.body?.provisionIfAbsent,
      },
      auth,
    );
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  /**
   * POST /api/escalations/:id/release
   * Release a claimed escalation back to the available pool.
   * Only the assigned actor (token user, or the badged person when an
   * X-LT-Acting-Token grant rides the request) may release their own claim.
   * `quiet: true` in the body performs the identical release without the
   * `released` event — bookkeeping releases only; default stays loud.
   * `reading: { payload?, evidence?, note? }` keeps what the releaser read on the row.
   */
  router.post('/:id/release', async (req, res) => {
    const auth = await effectiveWorkAuth(req, res);
    if (!auth) return;
    const result = await api.releaseEscalation(
      { id: req.params.id, quiet: req.body?.quiet === true, reading: req.body?.reading },
      auth,
    );
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  /**
   * POST /api/escalations/:id/cancel
   * Permanently cancel an escalation. Caller must hold the escalation's role
   * or have global escalation access. Terminal escalations return 409.
   */
  router.post('/:id/cancel', async (req, res) => {
    const result = await api.cancelSingleEscalation(
      { id: req.params.id },
      req.auth!,
    );
    res.status(result.status).json(result.data ?? { error: result.error });
  });
}
