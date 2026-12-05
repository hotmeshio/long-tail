import type { Router } from '../../lib/http';

import * as api from '../../api/escalations';

/**
 * Register metadata-based escalation lookup routes.
 * Must be registered BEFORE parameterized /:id routes.
 */
export function registerMetadataRoutes(router: Router): void {
  /**
   * GET /api/escalations/by-metadata
   * Find escalations by a metadata key-value pair.
   * Query: key, value, status?, limit?, offset?
   */
  router.get('/by-metadata', async (req, res) => {
    const result = await api.findByMetadata({
      key: req.query.key as string,
      value: req.query.value as string,
      status: req.query.status as string | undefined,
      limit: req.query.limit ? parseInt(req.query.limit as string, 10) : undefined,
      offset: req.query.offset ? parseInt(req.query.offset as string, 10) : undefined,
    }, req.auth!);
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  /**
   * POST /api/escalations/bind
   * Hold a need for a provider, then resolve the provider's offer with the need's id.
   * Body: { need: { id, holdMinutes?, metadata? }, offer: { signalKey, payload }, assignee }
   */
  router.post('/bind', async (req, res) => {
    const result = await api.bindEscalations(
      { need: req.body?.need, offer: req.body?.offer, assignee: req.body?.assignee },
      req.auth!,
    );
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  /**
   * POST /api/escalations/claim-by-metadata
   * Find and claim an escalation by metadata key-value pair.
   * Body: { key, value, durationMinutes?, assignee?, metadata?, provisionIfAbsent? }
   */
  router.post('/claim-by-metadata', async (req, res) => {
    const result = await api.claimByMetadata({
      key: req.body?.key,
      value: req.body?.value,
      durationMinutes: req.body?.durationMinutes,
      assignee: req.body?.assignee,
      metadata: req.body?.metadata,
      provisionIfAbsent: req.body?.provisionIfAbsent,
    }, req.auth!);
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  /**
   * POST /api/escalations/resolve-by-metadata
   * Find and resolve an escalation by metadata key-value pair.
   * Body: { key, value, resolverPayload, assignee?, metadata? }
   */
  router.post('/resolve-by-metadata', async (req, res) => {
    const result = await api.resolveByMetadata({
      key: req.body?.key,
      value: req.body?.value,
      resolverPayload: req.body?.resolverPayload,
      assignee: req.body?.assignee,
      metadata: req.body?.metadata,
    }, req.auth!);
    res.status(result.status).json(result.data ?? { error: result.error });
  });

  /**
   * POST /api/escalations/resolve-batch-item-by-metadata
   * Submit one declared item of a batch escalation selected by metadata facet.
   * Interim items return { outcome: 'accepted', remaining }; the LAST item
   * completes the escalation and wakes the waiting workflow with the full
   * collection.
   * Body: { key, value, itemKey, resolverPayload, metadata?, restrictRoles? }
   */
  router.post('/resolve-batch-item-by-metadata', async (req, res) => {
    const result = await api.resolveBatchItemByMetadata({
      key: req.body?.key,
      value: req.body?.value,
      itemKey: req.body?.itemKey,
      resolverPayload: req.body?.resolverPayload,
      metadata: req.body?.metadata,
      restrictRoles: req.body?.restrictRoles,
    }, req.auth!);
    res.status(result.status).json(result.data ?? { error: result.error });
  });
}
