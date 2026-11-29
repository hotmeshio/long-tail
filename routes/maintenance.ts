import { Router } from '../lib/http';

import * as api from '../api/maintenance';
import { sendGone } from '../lib/deprecation';
import { DBA_GONE_MESSAGE, DBA_SUCCESSOR_PATH } from './dba';

const router = Router();

/**
 * GET /api/config/maintenance
 * Return the current maintenance configuration.
 */
router.get('/', (_req, res) => {
  const result = api.getMaintenanceConfig();
  res.status(result.status).json(result.data ?? { error: result.error });
});

/**
 * PUT /api/config/maintenance
 * Retired: 410 Gone. The maintenance schedule is set in code at startup;
 * cleanup runs through guided retention at /api/maintenance/retention.
 */
router.put('/', (_req, res) => sendGone(res, DBA_SUCCESSOR_PATH, DBA_GONE_MESSAGE));

export default router;
