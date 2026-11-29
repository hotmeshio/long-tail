import { Router } from '../lib/http';

import * as api from '../api/dba';
import { DEPRECATION_HEADER, LINK_HEADER, successorLink, warnDeprecatedOnce } from '../lib/deprecation';
import { requireAdmin } from '../modules/auth';

const router = Router();

/** The guided retention API replaces these routes. */
export const DBA_SUCCESSOR_PATH = '/api/maintenance/retention';
export const DBA_DEPRECATION_LOG = '[lt-dba] deprecated route called; use guided retention at /api/maintenance/retention';

/** Mark a response from a deprecated route and note the first call in this process. */
function markDeprecated(res: { setHeader(name: string, value: string): unknown }, route: string): void {
  res.setHeader(DEPRECATION_HEADER, 'true');
  res.setHeader(LINK_HEADER, successorLink(DBA_SUCCESSOR_PATH));
  warnDeprecatedOnce(`dba:${route}`, DBA_DEPRECATION_LOG, { route });
}

/**
 * POST /api/dba/prune
 * Prune expired jobs, streams, and execution artifacts.
 *
 * @deprecated Use guided retention at /api/maintenance/retention: a reviewed,
 * confirmed, paced session with minimum retention per table.
 *
 * Body (all optional):
 *   expire         — retention period (default: '7 days')
 *   jobs           — hard-delete expired jobs (default: true)
 *   streams        — hard-delete expired streams (default: true)
 *   attributes     — strip execution artifacts (default: false)
 *   entities       — entity allowlist (string[])
 *   pruneTransient — delete jobs where entity IS NULL (default: false)
 *   keepHmark      — preserve hmark during stripping (default: false)
 *
 * Returns: { jobs, streams, attributes, transient, marked }
 */
router.post('/prune', requireAdmin, async (req, res) => {
  markDeprecated(res, 'prune');
  const appId = req.body.app_id;
  if (!appId) {
    res.status(400).json({ error: 'app_id is required' });
    return;
  }
  const result = await api.prune({
    appId,
    expire: req.body.expire,
    jobs: req.body.jobs,
    streams: req.body.streams,
    engineStreams: req.body.engineStreams,
    engineStreamsExpire: req.body.engineStreamsExpire,
    workerStreams: req.body.workerStreams,
    workerStreamsExpire: req.body.workerStreamsExpire,
    attributes: req.body.attributes,
    entities: req.body.entities,
    pruneTransient: req.body.pruneTransient,
    keepHmark: req.body.keepHmark,
  });
  res.status(result.status).json(result.data ?? { error: result.error });
});

/**
 * POST /api/dba/deploy
 * Deploy the server-side prune function and run migrations.
 * Idempotent — safe to call on startup or from CI/CD.
 *
 * @deprecated Guided retention at /api/maintenance/retention needs no deployed function.
 */
router.post('/deploy', requireAdmin, async (req, res) => {
  markDeprecated(res, 'deploy');
  const appId = req.body.app_id;
  if (!appId) {
    res.status(400).json({ error: 'app_id is required' });
    return;
  }
  const result = await api.deploy(appId);
  res.status(result.status).json(result.data ?? { error: result.error });
});

export default router;
