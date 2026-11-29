# Guided retention

Deletes the rows that pile up as work completes: finished jobs with their attribute rows, processed engine stream messages, processed worker stream messages, and ended escalations. Every delete runs as a deletion session from a plan someone reviewed and confirmed, or from a schedule someone confirmed. The code lives in `services/retention/`; [DB Maintenance](maintenance.md#guided-retention) covers the page and the start config.

## Plans

`createPlan` freezes the scope at the database clock, turns each requested age into an absolute cutoff, checks the minimum retention, surveys the tables with `DBA.surveyRetention`, and can rehearse one rolled-back batch per target to measure speed. It returns a plan signed with a key derived from `JWT_SECRET`. The plan carries the frozen cutoffs, the row count per target (the cap), the scope as relative ages, and a summary of the survey. Analyzing writes nothing.

A job is eligible when it finished, its engine retention ended before the frozen instant, it completed before the cutoff, no pending escalation names its workflow, and its root or parent workflow is not running. A stream message is eligible when it was processed before the cutoff and is not dead-lettered, unless dead letters are included. An escalation of the app is eligible when it ended (`resolved`, `cancelled`, `expired`) before the cutoff and no undelivered relay wait names it: `criteriaFor` adds `DURABLE_WAIT_REFERENCE` (`lt_durable_waits.escalation_id` with `delivered_at` null) to every escalations survey, rehearsal, batch and scheduled run. Escalations run last and cost one row each.

Minimum retention comes from the start config, `retention.minimumRetentionDays`, one value per target (`jobs`, `worker_streams`, `engine_streams`, `escalations`); jobs and messages default to 30 days, escalations to 90, and each is allowed down to 0. `minimums.ts` reads it once at startup and fails on an unknown key or a value outside 0 to 3650. The runner passes each target's minimum to `DBA.deleteRetentionBatch` as `minimumAgeDays`, so every batch's query applies it too.

## Sessions

`lt_retention_sessions` holds one row per session. A unique index over rows in `running`, `paused` or `cancelling` keeps at most one session active across every app instance. Starting takes a session advisory lock on a dedicated backend, then inserts the row; a second start gets 409. A plan id is unique, so a plan runs once.

The runner walks engine messages, then worker messages, then jobs, then escalations, oldest first, in batches sized toward a target time and capped by a row budget and by the rows left in the plan. After every batch it saves progress, watermarks, totals and a heartbeat in one update, which also returns any requested command. While resting or paused it reads the requested command every second and saves a heartbeat every ten. Guardrails (replication lag, backlog growth, sessions waiting on the runner, dead rows, repeated batch timeouts) pause it; pressure pauses lift after 30 seconds clear.

Pause, resume and cancel are one guarded update that records the command on an active row; the runner applies it after the current batch. A session whose heartbeat is older than 60 seconds while no backend holds the lock is marked `interrupted`, checked on reads, on start, and at boot. Resuming an interrupted session takes it over and continues from its saved watermarks under the same frozen plan and caps. On shutdown, a running session is left interrupted so it can resume.

## Schedules

`lt_retention_schedules` holds a scope of relative ages, a five-field cron evaluated in UTC (at most hourly), a row cap per run, and pacing. A schedule is usually made from a past session, which copies its scope. Creating one, enabling one, and changing its scope, cadence or cap each require the phrase `SCHEDULE <app> <DAILY|WEEKLY|MONTHLY|HOURLY|CUSTOM>`.

Each enabled schedule runs under one HotMesh cron job on topic `lt.retention.schedule`. A change of cadence, or enabling, arms a fresh job id and stops the replaced one after the commit; disabling or deleting stops the job. A tick fires only when its job id is the schedule's current one. At boot every enabled schedule is re-armed, which registers the instance as a tick worker; nothing is armed when no schedule exists.

A fire resolves the ages against the database clock, rechecks the minimum retention, surveys, caps the planned rows across targets oldest first (a job costs one row plus its attribute rows), and starts a scheduled session as the schedule's owner. A fire while another session is active, with nothing in scope, or with ages inside the minimum retention, is recorded as a `skipped` session; a fire that cannot plan is recorded as `failed`. A completed session resets the failure streak; three failed runs in a row turn the schedule off. Run now takes the same path.

A jobs batch takes the window of oldest jobs in scope first (the `expired_at` index, the keyset watermark and the batch limit), then checks the protections on that window and locks the unprotected rows. The watermark passes the whole window, protected rows included, so each batch reads a bounded number of rows.

## Surfaces

- **HTTP:** mounted at `/api/maintenance/retention`, superadmin or engineer only: `GET /policy`, `GET /overview`, `POST /plans`, `GET|POST /sessions`, `GET /sessions/:id`, `POST /sessions/:id/{pause|resume|cancel}`, `GET|POST /schedules`, `POST /schedules/preview`, `PATCH|DELETE /schedules/:id`, `POST /schedules/:id/run`. See [Retention HTTP API](api/http/retention.md).
- **SDK:** `lt.retention` on `createClient()`, and `api.retention`. See [Retention SDK](api/sdk/retention.md).
- **MCP:** six tools on `long-tail-admin` for an OAuth client the person granted DB Maintenance at consent: overview, review, start, a session, session history, and pause, resume or cancel. Schedules stay on the dashboard, HTTP and SDK. See [MCP access](mcp-access.md).

Events: `system.maintenance.retention.session.<id>.<verb>` with the session in `data`, and `system.maintenance.retention.schedule.<id>.<verb>` with the schedule.

## Files

Under `services/retention/`:

- `planner.ts`, `plan-token.ts`, `advice.ts`, `policy.ts`, `minimums.ts`, `apps.ts`: plans, minimum retention, pacing
- `runner.ts`, `session-state.ts`, `session-backend.ts`, `pressure-watch.ts`, `pacing.ts`, `guardrails.ts`: the batch walk
- `session-store.ts`, `sessions.ts`: the sessions table and the service the API calls
- `schedules.ts`, `schedule-fire.ts`, `schedule-outcome.ts`, `schedule-jobs.ts`, `cadence.ts`: schedules
- `overview.ts`, `lifecycle.ts`: the overview, startup and shutdown
- `sql.ts`, `constants.ts`, `types.ts`, `errors.ts`, `clock.ts`
