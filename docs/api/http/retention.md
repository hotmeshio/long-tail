# Retention API

Guided retention deletes finished jobs (with their attribute rows), processed engine and worker stream messages, and ended escalations. Every delete runs from a signed plan produced by a dry run, after a typed confirmation, in paced batches that stop at the planned counts. See [Guided retention](../../retention.md) for how sessions, guardrails and schedules work, and [DB Maintenance](../../maintenance.md#guided-retention) for the minimum retention per table.

Every route is mounted at `/api/maintenance/retention` and requires builder access (superadmin, or the `engineer` role). The routes run on the native HotMesh engine. Errors answer `{ "error": "<message>" }`.

## Policy and overview

```
GET /api/maintenance/retention/policy
```

The apps a plan may target, each target's minimum retention, pacing bounds and defaults, guardrail limits, schedule bounds, the plan lifetime, and `signingReady` (false when `JWT_SECRET` is unset, so plans cannot be signed). Returns `RetentionPolicy`.

```
GET /api/maintenance/retention/overview?appId=durable
```

Sizes, row counts and oldest rows per target for one app, the active session, and schedule counts. `appId` defaults to `durable`.

```json
{
  "overview": { "appId": "durable", "schema": "durable", "readAt": "2026-11-29T01:20:00.000Z", "targets": [ ... ], "backlog": { "engine": 0, "worker": 0 } },
  "active": null,
  "schedules": { "total": 1, "enabled": 1, "nextRunAt": "2026-12-01T08:00:00.000Z" }
}
```

## Plans

```
POST /api/maintenance/retention/plans
```

The dry run. Freezes absolute cutoffs at the database clock, counts what each target would delete and keep (by reason), and returns a signed plan. Deletes nothing.

**Request body** (`RetentionPlanRequest`):

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `appId` | `string` | Yes | App schema to clean |
| `targets` | `array` | Yes | One entry per table: `target` (`jobs`, `engine_streams`, `worker_streams`, `escalations`), exactly one of `olderThan: { amount, unit }` (`hours`, `days`, `weeks`, `months`) or `before` (ISO 8601), and `includeDeadLettered` for streams |
| `rehearse` | `boolean` | No | Run one rolled-back batch per target to measure the delete rate. Default `true` |

```json
{
  "appId": "durable",
  "targets": [
    { "target": "jobs", "olderThan": { "amount": 3, "unit": "months" } },
    { "target": "engine_streams", "olderThan": { "amount": 3, "unit": "months" } }
  ],
  "rehearse": false
}
```

**Response 200** (`RetentionPlanResponse`):

```json
{
  "plan": {
    "id": "2afc33a1a329",
    "token": "<signed plan>",
    "appId": "durable",
    "asOf": "2026-11-29T01:28:00.000Z",
    "expiresAt": "2026-11-29T01:43:00.000Z",
    "targets": [{ "target": "jobs", "before": "2026-08-29T01:28:00.000Z", "includeDeadLettered": false, "eligible": 34372 }],
    "totalEligible": 34372,
    "confirmPhrase": "DELETE 34,372 FROM durable"
  },
  "survey": { ... },
  "rehearsal": null,
  "advice": { "level": "heavy", "totalRows": 6118744, "estimatedSeconds": null, "messages": [ ... ], "suggestedSteps": [ ... ] }
}
```

A plan is valid for 15 minutes. A cutoff closer to now than the target's minimum retention answers 422.

## Sessions

```
POST /api/maintenance/retention/sessions
```

Starts a deletion session from a plan. Body: `{ "token": "<plan.token>", "confirm": "<plan.confirmPhrase>", "pacing"?: { "targetBatchMs", "maxRowsPerBatch", "restRatio", "maxMinutes" } }`. Returns `202 { "session": RetentionSession }`.

| Status | When |
|--------|------|
| 400 | The token is missing, unreadable, or its signature does not match |
| 409 | Another session is active, or this plan already ran |
| 410 | The plan expired; review again |
| 422 | The phrase differs from the plan's, or the plan has no rows in scope |

```
GET /api/maintenance/retention/sessions?status=&kind=&scheduleId=&limit=&offset=
```

Session history, newest first. `limit` defaults to 25 (at most 100). Returns `{ "sessions": RetentionSession[], "total": number, "active": RetentionSession | null }`.

```
GET /api/maintenance/retention/sessions/:id
```

One session: status, progress per target, totals, rate, guardrails, who started it, and `resumable`. Returns `{ "session": RetentionSession }`.

```
POST /api/maintenance/retention/sessions/:id/pause
POST /api/maintenance/retention/sessions/:id/resume
POST /api/maintenance/retention/sessions/:id/cancel
```

Records the command; the session applies it after its current batch. Resume on an interrupted session continues it from its saved position. Returns `{ "session": RetentionSession }`; 409 when the command does not apply to the session's status.

## Schedules

```
GET    /api/maintenance/retention/schedules
POST   /api/maintenance/retention/schedules/preview
POST   /api/maintenance/retention/schedules
PATCH  /api/maintenance/retention/schedules/:id
DELETE /api/maintenance/retention/schedules/:id
POST   /api/maintenance/retention/schedules/:id/run
```

A schedule repeats a scope of relative ages on a five-field cron evaluated in UTC (at most hourly), with a row cap per run. Create one from a past session (`sessionId`) or from `appId` and `scope`, plus `cron`, optional `name`, `maxRowsPerRun` and `pacing`, and `confirm`.

`preview` takes the same body and returns `RetentionSchedulePreview`: the cadence in words, the next fire times, the row cap, `confirmPhrase` (`SCHEDULE <app> <DAILY|WEEKLY|MONTHLY|HOURLY|CUSTOM>`), and any `problems`. Creating a schedule, enabling one, and changing its scope, cron or cap each require that phrase in `confirm`; a missing or different phrase answers 422.

Create returns `201 { "schedule": RetentionSchedule }`; update and delete return `{ "schedule": RetentionSchedule }`; list returns `{ "schedules": RetentionSchedule[] }`. `run` fires the schedule now and returns `202 { "session": RetentionSession }`.

## Events

Sessions publish `system.maintenance.retention.session.<id>.<verb>` with the session in `data`; schedules publish `system.maintenance.retention.schedule.<id>.<verb>` with the schedule. See [Events](../../events.md).

## Other surfaces

- SDK: [`lt.retention`](../sdk/retention.md)
- MCP: the retention tools on `long-tail-admin`, for a client the person granted DB Maintenance at consent. See [MCP access](../../mcp-access.md).
