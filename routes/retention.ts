import { Router, type Response } from '../lib/http';

import * as api from '../api/retention';
import { requireBuilder } from '../modules/auth';
import type { RetentionSessionCommand } from '../types/retention';
import type { LTApiResult } from '../types/sdk';

const router = Router();

router.use(requireBuilder);

function send(res: Response, result: LTApiResult): void {
  res.status(result.status).json(result.data ?? { error: result.error });
}

/** GET /api/maintenance/retention/policy */
router.get('/policy', async (_req, res) => send(res, await api.getRetentionPolicy()));

/** GET /api/maintenance/retention/overview?appId= */
router.get('/overview', async (req, res) => send(res, await api.getRetentionOverview(req.query.appId as string | undefined)));

/** POST /api/maintenance/retention/plans, body RetentionPlanRequest */
router.post('/plans', async (req, res) => send(res, await api.createRetentionPlan(req.body ?? {}, req.auth!)));

/** GET /api/maintenance/retention/sessions?status=&kind=&scheduleId=&limit=&offset= */
router.get('/sessions', async (req, res) => send(res, await api.listRetentionSessions(req.query as api.SessionListInput)));

/** POST /api/maintenance/retention/sessions, body { token, confirm, pacing? } */
router.post('/sessions', async (req, res) => send(res, await api.startRetentionSession(req.body ?? {}, req.auth!)));

/** GET /api/maintenance/retention/sessions/:id */
router.get('/sessions/:id', async (req, res) => send(res, await api.getRetentionSession(String(req.params.id))));

/** POST /api/maintenance/retention/sessions/:id/:command (pause | resume | cancel) */
router.post('/sessions/:id/:command', async (req, res) => {
  send(res, await api.commandRetentionSession(String(req.params.id), String(req.params.command) as RetentionSessionCommand, req.auth!));
});

/** GET /api/maintenance/retention/schedules */
router.get('/schedules', async (_req, res) => send(res, await api.listRetentionSchedules()));

/** POST /api/maintenance/retention/schedules/preview, body RetentionScheduleRequest */
router.post('/schedules/preview', async (req, res) => send(res, await api.previewRetentionSchedule(req.body ?? {})));

/** POST /api/maintenance/retention/schedules, body RetentionScheduleRequest */
router.post('/schedules', async (req, res) => send(res, await api.createRetentionSchedule(req.body ?? {}, req.auth!)));

/** PATCH /api/maintenance/retention/schedules/:id, body RetentionSchedulePatch */
router.patch('/schedules/:id', async (req, res) => send(res, await api.updateRetentionSchedule(String(req.params.id), req.body ?? {}, req.auth!)));

/** DELETE /api/maintenance/retention/schedules/:id */
router.delete('/schedules/:id', async (req, res) => send(res, await api.deleteRetentionSchedule(String(req.params.id), req.auth!)));

/** POST /api/maintenance/retention/schedules/:id/run */
router.post('/schedules/:id/run', async (req, res) => send(res, await api.runRetentionSchedule(String(req.params.id), req.auth!)));

export default router;
