# lt.retention

Guided retention in process: review a scope, start a paced deletion session from the signed plan, follow and steer it, and repeat it on a schedule. The same API layer serves [`/api/maintenance/retention`](../http/retention.md); see [Guided retention](../../retention.md) for how sessions, guardrails and schedules work.

Calls that act (`createPlan`, `startSession`, `commandSession`, `createSchedule`, `updateSchedule`, `deleteSchedule`, `runSchedule`) use the client's `auth`, or an `auth` passed as the last argument, and answer `401` without one. The HTTP routes require builder access; in process, the host decides who calls. The same functions are exported as `api.retention`, and every type below is exported from the package.

## getPolicy

Apps a plan may target, minimum retention per target, pacing bounds, guardrail limits, schedule bounds and the plan lifetime.

```typescript
const { data } = await lt.retention.getPolicy();
```

**Returns:** `LTApiResult<RetentionPolicy>`

---

## getOverview

Sizes, row counts and oldest rows per target for one app, the active session, and schedule counts.

```typescript
const { data } = await lt.retention.getOverview('durable');
```

**Parameters:** `appId?: string` (default `durable`)

**Returns:** `LTApiResult<RetentionOverviewResponse>`

---

## createPlan

The dry run. Freezes cutoffs at the database clock, counts what each target would delete and keep, and returns a signed plan with its confirmation phrase. Deletes nothing.

```typescript
const { data } = await lt.retention.createPlan({
  appId: 'durable',
  targets: [
    { target: 'jobs', olderThan: { amount: 3, unit: 'months' } },
    { target: 'escalations', olderThan: { amount: 6, unit: 'months' } },
  ],
  rehearse: false,
});
// data.plan.token, data.plan.confirmPhrase ("DELETE 34,372 FROM durable"), data.advice
```

**Parameters:** `RetentionPlanRequest`: `appId`, `targets` (each `target`, exactly one of `olderThan` or `before`, and `includeDeadLettered` for streams), `rehearse` (default `true`)

**Returns:** `LTApiResult<RetentionPlanResponse>`; `422` when a cutoff is inside the target's minimum retention

---

## startSession

Starts a deletion session from a plan within its 15 minutes.

```typescript
const { status, data } = await lt.retention.startSession({
  token: plan.token,
  confirm: plan.confirmPhrase,
});
// status 202, data.session
```

**Parameters:** `RetentionSessionRequest`: `token`, `confirm`, optional `pacing`

**Returns:** `LTApiResult<{ session: RetentionSession }>`; `409` when another session is active or the plan already ran, `410` when the plan expired, `422` when the phrase differs

---

## listSessions / getSession

```typescript
const { data } = await lt.retention.listSessions({ status: 'completed', limit: 25, offset: 0 });
const { data: one } = await lt.retention.getSession(data.sessions[0].id);
```

**Returns:** `LTApiResult<RetentionSessionsResponse>` (`sessions`, `total`, `active`) and `LTApiResult<{ session: RetentionSession }>`

---

## commandSession

Pause, resume or cancel. The session applies the command after its current batch; resume on an interrupted session continues it from its saved position.

```typescript
await lt.retention.commandSession(sessionId, 'pause');
```

**Parameters:** `id: string`, `command: 'pause' | 'resume' | 'cancel'`, `auth?: LTApiAuth`

**Returns:** `LTApiResult<{ session: RetentionSession }>`; `409` when the command does not apply

---

## Schedules

| Method | Parameters | Returns |
|--------|-----------|---------|
| `listSchedules()` | | `{ schedules: RetentionSchedule[] }` |
| `previewSchedule(request)` | `RetentionScheduleRequest` | `RetentionSchedulePreview` with `confirmPhrase` and `problems` |
| `createSchedule(request, auth?)` | `RetentionScheduleRequest` (`sessionId`, or `appId` and `scope`; `cron`; `confirm`) | `201 { schedule }` |
| `updateSchedule(id, patch, auth?)` | `RetentionSchedulePatch` | `{ schedule }` |
| `deleteSchedule(id, auth?)` | | `{ schedule }` |
| `runSchedule(id, auth?)` | | `202 { session }` |

Creating a schedule, enabling one, and changing its scope, cron or cap each require the preview's `confirmPhrase` in `confirm`.

```typescript
const preview = await lt.retention.previewSchedule({ sessionId, cron: '0 8 * * *', confirm: '' });
await lt.retention.createSchedule({ sessionId, cron: '0 8 * * *', confirm: preview.data.confirmPhrase });
```
