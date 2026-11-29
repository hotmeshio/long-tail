import { Router } from '../lib/http';

import { sendGone } from '../lib/deprecation';

const router = Router();

/** The guided retention API replaces these routes. */
export const DBA_SUCCESSOR_PATH = '/api/maintenance/retention';
export const DBA_GONE_MESSAGE = 'This route is retired; use guided retention at /api/maintenance/retention';

/**
 * POST /api/dba/prune
 * Retired: 410 Gone. Guided retention at /api/maintenance/retention runs a
 * reviewed, confirmed, paced session with minimum retention per table.
 */
router.post('/prune', (_req, res) => sendGone(res, DBA_SUCCESSOR_PATH, DBA_GONE_MESSAGE));

/**
 * POST /api/dba/deploy
 * Retired: 410 Gone. Guided retention needs no deployed function.
 */
router.post('/deploy', (_req, res) => sendGone(res, DBA_SUCCESSOR_PATH, DBA_GONE_MESSAGE));

export default router;
