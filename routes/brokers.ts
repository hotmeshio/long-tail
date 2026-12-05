import { Router } from '../lib/http';

import * as brokersApi from '../api/brokers';
import { requireRoleManager } from '../modules/auth';

const router = Router();

/**
 * GET /api/brokers
 * Declared brokers with holder, state, last pass and counts.
 */
router.get('/', requireRoleManager, async (_req, res) => {
  const result = await brokersApi.listBrokers();
  res.status(result.status).json(result.data ?? { error: result.error });
});

export default router;
