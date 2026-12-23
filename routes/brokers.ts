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

/**
 * POST /api/brokers/:name/wake
 * Ask the container that runs the broker for a pass soon. Open to any
 * authenticated caller here; the api checks the broker's `wakeRoles`.
 */
router.post('/:name/wake', async (req, res) => {
  const result = await brokersApi.wakeBroker({ name: String(req.params.name) }, req.auth!);
  res.status(result.status).json(result.data ?? { error: result.error });
});

/**
 * PUT /api/brokers/:name/position
 * Replace the broker's position. Body: `{ position }`; null clears it.
 */
router.put('/:name/position', requireRoleManager, async (req, res) => {
  const result = await brokersApi.setBrokerPosition({ name: String(req.params.name), position: req.body?.position ?? null }, req.auth!);
  res.status(result.status).json(result.data ?? { error: result.error });
});

export default router;
