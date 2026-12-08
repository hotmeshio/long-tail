# lt.escalations

Manage human-in-the-loop escalations -- list, claim, resolve, and bulk-operate on workflow escalations.

## Work-Surface Scope

Escalation methods enforce the caller's role work-surface scope server-side; the SDK method signatures are unchanged. For a `member`:

- `read_scope` governs **search** — `list`, `listAvailable`, `findByMetadata`, `getStats`, and a single `get` return only the escalations the member is allowed to see. `read_scope=self` limits this to items assigned to the member; `read_scope=all` exposes the whole role queue.
- `write_scope` governs **claim / ack (resolve) / delete (cancel)** — a member with `write_scope=self` may only `claim`, `resolve`, and `cancel` items already assigned to them. `release`, `escalate`, and `create` (standalone) are queue-management verbs and require `write_scope=all`.

`admin` and `superadmin` ignore scope and act on the whole queue. Scope is set when a role is assigned — see [`lt.users.addRole`](users.md) and [Roles API — Work-Surface Scope](../http/roles.md).

## create

Create an escalation. The caller must hold the target role or be a superadmin.

```typescript
const result = await lt.escalations.create({
  type: 'approval',
  role: 'reviewer',
  description: 'Review deployment to production',
  metadata: {
    form_schema: {
      properties: {
        approved: { type: 'boolean', default: false, description: 'Approve?' },
        environment: { type: 'string', enum: ['staging', 'production'] },
        api_key: { type: 'string', format: 'password', description: 'Deploy key' },
      },
    },
  },
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | `string` | Yes | Escalation category |
| `role` | `string` | Yes | Target role for the reviewer queue |
| `subtype` | `string` | No | Subcategory (defaults to `type`) |
| `description` | `string` | No | A short sentence for the list and the detail heading: "T-8407 needs edging", "PRN-001 is printing T-8407" |
| `priority` | `number` | No | 1 (highest) to 4 (lowest), default: 2 |
| `envelope` | `string` | No | JSON-serialized workflow envelope |
| `metadata` | `object` | No | Arbitrary metadata; include `form_schema` for typed resolver forms |
| `escalation_payload` | `string` | No | JSON context data shown to the reviewer |
| `signal_key` | `string` | No | Creates the row once per key (1-255 characters). A repeat on the same role returns the row that holds the key, whatever its status |
| `accumulate` | `object` | No | Opens the row as an accumulator, `{ max?, unique?, resolveAtMax? }`, so items are added before it resolves |

**Returns:** `LTApiResult<Escalation>` with status 201 for a new row; 200 with the existing row when `signal_key` is already held on the same role; 409 when a row on another role holds it.

A keyed row resolves through `resolveBySignalKey` like a workflow's. Use a key prefix of your own (`machine-request:`, `plate-swap:`), so a key never collides with a `conditional()` signal id: a workflow that later waits on a held key parks no row of its own.

**Auth:** Required (RBAC enforced)

---

## list

List escalations with optional filters, scoped to the authenticated user's roles.

```typescript
const result = await lt.escalations.list({
  status: 'pending',
  role: 'reviewer',
  limit: 25,
});

// Faceted query — a "facet" is a key/value INSIDE the row's metadata JSONB. The
// filter AND the count run in SQL, role-scoped; nothing is filtered client-side.
const faceted = await lt.escalations.list({
  status: 'pending',
  facets: { flags: 'too_short' },                  // metadata @> { flags: 'too_short' }
  range: [{ facet: 'confidence', op: '<=', value: 0.7 }],
  block: [{ outcome: 'success' }],                 // exclude completed
  exists: ['needsReview'],
  orderBy: [{ field: 'metadata.confidence', numeric: true, direction: 'asc' }],
  limit: 50,
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `status` | `string` | No | Filter by `pending`, `resolved`, `cancelled`, or `expired` |
| `role` | `string` | No | Filter by assigned role |
| `roles` | `string[]` | No | Restrict to these roles (`role = ANY`) — narrows within the caller's scope, never widens past it |
| `type` | `string` | No | Filter by workflow type |
| `subtype` | `string` | No | Filter by subtype |
| `assigned_to` | `string` | No | Filter by assigned user ID |
| `priority` | `number` | No | Filter by priority (1--4) |
| `facets` | `Record<string, any>` | No | Required metadata facets — `metadata @> facets` (AND, GIN-served). `{ k: v }` means `metadata.k == v` for a top-level scalar; for nested/arrays it is JSONB **containment** |
| `block` | `Record<string, any>[]` | No | Exclude rows whose metadata contains ANY of these facet sets — `NOT (metadata @> ANY(block))` |
| `range` | `{ facet, op, value }[]` | No | Numeric range over a metadata facet, e.g. `{ facet: 'confidence', op: '<=', value: 0.7 }` |
| `exists` | `string[]` | No | Metadata keys that must be present — `metadata ? key` |
| `available` | `boolean` | No | `true` = unclaimed/expired only; `false` = held now |
| `search` | `string` | No | Exact-match by correlation id — escalation id, workflow id, or origin id (index-served). To match a value inside metadata, use `facets` instead |
| `limit` | `number` | No | Max results (default: 50) |
| `offset` | `number` | No | Pagination offset |
| `sort_by` | `string` | No | Column to sort by (e.g. `created_at`, `priority`) |
| `order` | `string` | No | `asc` or `desc` |
| `orderBy` | `{ field, direction?, numeric? }[]` | No | Multi-key sort over columns or a metadata path written `metadata.<key>` (set `numeric` for numeric sort) |

When any faceted element (`facets`/`block`/`range`/`exists`/`roles`/`available`/`orderBy`) is
present the request runs through the scoped faceted query; otherwise the simple list path is used.
See [Faceted Routing — the human / operations query](../../faceted-routing.md#the-human--operations-query).

**Returns:** `LTApiResult<{ escalations, total }>`

**Auth:** Required

---

## listAvailable

List escalations available for claim (pending and not actively claimed).

```typescript
const result = await lt.escalations.listAvailable({
  role: 'reviewer',
  limit: 10,
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `role` | `string` | No | Filter by role |
| `type` | `string` | No | Filter by workflow type |
| `subtype` | `string` | No | Filter by subtype |
| `priority` | `number` | No | Filter by priority (1--4) |
| `limit` | `number` | No | Max results (default: 50) |
| `offset` | `number` | No | Pagination offset |
| `sort_by` | `string` | No | Column to sort by |
| `order` | `string` | No | `asc` or `desc` |

Also accepts the same faceted parameters as [`list`](#list) (`facets`, `block`, `range`,
`exists`, `roles`, `orderBy`), pinned to the available pool.

**Returns:** `LTApiResult<{ escalations, total }>`

**Auth:** Required

---

## listTypes

List all distinct escalation type values.

```typescript
const result = await lt.escalations.listTypes();
```

**Parameters:** None (pass `{}` or `undefined`).

**Returns:** `LTApiResult<{ types: string[] }>`

**Auth:** Not required

---

## getStats

Get aggregate escalation statistics scoped to the user's roles.

```typescript
const result = await lt.escalations.getStats({ period: '24h' });
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `period` | `string` | No | Time window (`1h`, `24h`, `7d`, `30d`) |

**Returns:** `LTApiResult<{ pending, claimed, created, resolved, by_role, by_type }>`

**Auth:** Required

---

## get

Get a single escalation by ID.

```typescript
const result = await lt.escalations.get({ id: 'esc_123' });
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Escalation UUID |

**Returns:** `LTApiResult<Escalation>` -- returns 403 if user lacks the role, 404 if not found.

**Auth:** Required

---

## openWait

Open the escalation a workflow on a durable provider (Temporal, DBOS) waits on. The same operation as `POST /api/escalations/waits`, with the same validation and role checks. A provider worker running in the same process as Long Tail calls this instead of the HTTP route.

```typescript
const lt = createClient({ auth: { userId: workflowBotId } });

const result = await lt.escalations.openWait({
  workflowId: 'order-123',
  waitKey: 'review',
  role: 'reviewer',
  type: 'order-review',
  metadata: { orderId: 'order-123' },
});
// { status: 201, data: { escalationId, status: 'pending', created: true } }
```

**Parameters:** the body of `POST /api/escalations/waits`; see [Durable providers](../../durable-providers.md#opening-a-wait). `workflowId`, `waitKey`, `role` and `type` are required.

**Returns:** `LTApiResult<{ escalationId: string; status: string; created: boolean }>` -- 201 when created, 200 for a repeat of the same `(workflowId, runScope, waitKey)`, 400 for an invalid body, 403 without write access to the role, 404 when `originId` or `parentId` names no escalation the caller can read, 409 when the signal key is held, 501 when HotMesh runs workflows.

**Auth:** Required

---

## getFiles

Sign the stored files an escalation names (`envelope.files`). Enforces the same read scope as `get`; the refs on the row grant links to exactly the files they name. See [files](../../hitl/files.md).

```typescript
const result = await lt.escalations.getFiles({ id: 'esc_123' });
// result.data.files → [{ as, path, name, contentType, url?, expiresAt?, error? }]
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Escalation UUID |

**Returns:** `LTApiResult<{ files }>`

---

## getLookups

Resolve the versioned knowledge lookups pinned on an escalation (`envelope.lookups`). Enforces the same read scope as `get`; the refs on the row grant exactly the pinned editions they name. See [lookups](../../hitl/lookups.md).

```typescript
const result = await lt.escalations.getLookups({ id: 'esc_123' });
// result.data.lookups → [{ domain, key, version, as?, data, missing? }]
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Escalation UUID |

**Returns:** `LTApiResult<{ lookups }>` -- each entry is `{ domain, key, version, as?, data, missing? }`.

**Auth:** Required

---

## getByWorkflowId

List the escalations for a given workflow ID. With `auth` as the second argument, only the escalations that caller may read; without it, every escalation.

```typescript
const result = await lt.escalations.getByWorkflowId({ workflowId: 'wf_abc' });
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `workflowId` | `string` | Yes | HotMesh workflow ID |

**Returns:** `LTApiResult<{ escalations }>`

**Auth:** Optional (filters to the caller's readable escalations when provided)

---

## escalate

Route a pending escalation to a different role.

```typescript
const result = await lt.escalations.escalate({
  id: 'esc_123',
  targetRole: 'senior-reviewer',
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Escalation UUID |
| `targetRole` | `string` | Yes | Destination role |

**Returns:** `LTApiResult<Escalation>` -- returns 403 if not authorized, 404 if not found, 409 if not pending.

**Auth:** Required

---

## claim

Claim a pending escalation for the authenticated user.

```typescript
const result = await lt.escalations.claim({
  id: 'esc_123',
  durationMinutes: 60,
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Escalation UUID |
| `durationMinutes` | `number` | No | Claim duration (default: 30) |

**Returns:** `LTApiResult<{ escalation, isExtension }>` -- returns 403 if user lacks the role, 404 if not found, 409 if not available.

**Auth:** Required

---

## release

Release a claimed escalation back to the pool.

```typescript
const result = await lt.escalations.release({ id: 'esc_123' });
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Escalation UUID |

**Returns:** `LTApiResult<{ escalation }>` -- returns 409 if not claimed by the caller.

**Auth:** Required

---

## resolve

Resolve a pending escalation with a human-provided payload.

Supports two resolution paths: signal-routed (sends payload to a paused workflow) and re-run (restarts the workflow with resolver data injected). Password fields are replaced with ephemeral tokens.

```typescript
const result = await lt.escalations.resolve({
  id: 'esc_123',
  resolverPayload: { approved: true, comment: 'Looks good' },
  metadata: { outcome: 'approved', reviewedBy: 'alice', durationMs: 1_240 },
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Escalation UUID |
| `resolverPayload` | `Record<string, any>` | Yes | Human decision data — resumes the paused workflow; not indexed |
| `metadata` | `Record<string, any>` | No | Outcome facets merged into the row's GIN-indexed metadata. Records *what happened* (disposition, timing) next to *what was asked*; `@>`-queryable. See [Recording the outcome](#recording-the-outcome-on-resolve) |

**Returns:** `LTApiResult<{ signaled, escalationId, workflowId }>` (signal path) or `LTApiResult<{ started, escalationId, workflowId }>` (re-run path) -- returns 404 if not found, 409 if not pending.

**Auth:** Required

---

## Recording the outcome on resolve

Every resolve path — `resolve`, `resolveBySignalKey`, the HTTP routes, the MCP tools, and the
in-process `EscalationService.resolveEscalation` — takes an optional `metadata` patch. It is
merged, not replaced, into the row's GIN-indexed metadata, recording the **outcome** on the
same row that carried the **intent**.

```typescript
await lt.escalations.resolve({
  id: 'esc_123',
  resolverPayload: { approved: true },           // resumes the workflow; not indexed
  metadata: { outcome: 'approved', durationMs: 1_240 }, // recorded on the row; @>-queryable
});
```

The patch is distinct from `resolverPayload`: the payload is delivered to the waiting workflow
as `condition()`'s return value; the patch is the durable, queryable record. Intent and
outcome live on one row — no side table:

```typescript
await lt.escalations.findByMetadata({ key: 'outcome', value: 'approved' });
// every resolved row that was approved — with its disposition and duration
```

The in-process library takes the same patch as a third argument:
`resolveEscalation(id, payload, metadata)` and `resolveEscalationBySignalKey(signalKey, payload, metadata)`.

---

## conditional (workflow helper)

Wait for a signal and automatically resolve the associated escalation. This is the counterpart to `executeLT` — where `executeLT` wraps `startChild` + `condition`, `conditional` wraps `condition` + escalation resolution.

```typescript
conditional<T>(signalId: string, escalation?: ConditionQueueConfig): Promise<T | false | null>
```

> `conditionLT` is a deprecated alias of `conditional`. Existing code continues to work.

### Two ways to pause on an escalation

There are two ways to make a workflow pause as a claimable escalation, and they are not equivalent in cost:

- **Native `condition(signalId, escalationConfig)` — the efficient primitive.** HotMesh's `condition` takes an optional escalation config as its second argument. The row is written inside the workflow's Leg1 checkpoint, with `signal_key = signalId`. Resolving it (`resolve` / `resolveBySignalKey`) marks the row resolved **and** delivers the signal in one guarded transaction, resuming the job in place. No create activity, no enrich step, and **no proxy-activity round-trip on the resume** — the resolve is the whole transaction. This is the path to prefer.

- **`conditional(signalId, config?)` — long-tail sugar.** With a config it delegates to the native efficient `condition` above (same atomic behavior — use it freely). Without a config it also supports the older **two-step** pattern: an escalation created separately, where the resume injects `$escalation_id` and `conditional` resolves it through a durable `proxyActivity` (`ltResolveEscalation`). That extra activity round-trip is the cost of the two-step form; the efficient form (and native `condition`) avoid it.

Reach for native `condition(signalId, config)` when you want the leanest path; reach for `conditional` for the ergonomic wrapper or to support the legacy two-step flow. Both resume the same row, and both accept the resolve-time `metadata` patch (the efficient path merges it in the single guarded UPDATE; the two-step path forwards it through `ltResolveEscalation` into that same atomic resolve).

### Atomic form (recommended)

Pass an escalation config as the second argument. The escalation row is written inside the workflow's Leg1 checkpoint — one commit, crash-safe: no separate `ltCreateEscalation` activity, no enrich step. `signal_key` is set to `signalId`, so the dashboard resolve endpoint (resolve-by-id → Path 0) and `POST /escalations/resolve-by-signal-key` resume *this* job in place, and `system.escalation.{role}.{id}.created` fires automatically.

`conditional` returns `T | false | null`:
- `T` — the resolver's payload (normal resolution)
- `false` — the SLA timer fired first (`config.timeout`); the row is now `status='expired'`
- `null` — the escalation was cancelled (workflow terminated or explicit `POST /api/escalations/:id/cancel`)

Always guard for `null` and `false` before accessing the payload:

```typescript
import { conditional } from '@hotmeshio/long-tail';

export async function stationWorker(envelope: LTEnvelope) {
  const ctx = Durable.workflow.workflowInfo();
  const signalId = `station-done-${ctx.workflowId}`;

  const decision = await conditional<{ approved: boolean }>(signalId, {
    role: 'qc-inspector',
    type: 'orderPipeline',
    subtype: 'qc',
    priority: 2,
    description: 'Inspect the order and approve',
    workflowType: 'stationWorker',
    metadata: { orderId: envelope.data.orderId, station: 'qc' },
    envelope: { instructions: 'Review and approve or reject' },
    timeout: '24h',   // SLA for this worklist row
  });

  if (decision === false) {
    // SLA passed: the workflow resumed on the timer and the engine transitioned
    // the row pending → expired atomically. A late resolve returns
    // already-expired, and system.escalation.{role}.{id}.expired fired for dashboards.
    return { type: 'return' as const, data: { autoRejected: 'sla' } };
  }
  if (decision === null) {
    return { type: 'return' as const, data: { cancelled: true } };
  }
  // decision is clean — the escalation was resolved by the resolve endpoint
}
```

### SLA-gated waits (`timeout`)

`ConditionQueueConfig.timeout` arms the same resume timer as
`condition(signalId, '24h')` **in the same single Leg1 write** that creates the
escalation row. The race is resolved atomically on both sides: a signal that
arrives first resolves the row normally and the timer is inert; a timer that
fires first resumes the workflow with `false` and expires the row in a guarded
UPDATE, so operators can never resolve into a workflow that already moved on.
`expiresAt`, by contrast, is display metadata on the row — it arms nothing.

### Open accumulation (`accumulate`)

`conditionalAccumulator<P, R>(signalId, config)` is `conditional` typed for an open accumulator: the config carries `accumulate: { max?, resolveAtMax?, unique? }`, and the wait resolves with `AccumulatorResult<P, R>` (`{ $accumulated: AccumulatedItem<P>[], $trigger: 'count' | 'timeout' | 'resolve', ...R }`) on every terminal path except cancel (`null`). `false` is not in the return type because a timeout delivers the collection. `P` types each item's payload; `R` types the resolver payload merged in when a person closes the container by hand.

```typescript
import { conditionalAccumulator } from '@hotmeshio/long-tail';

const bin = await conditionalAccumulator<BagV1, { shippedBy?: string }>(signalId, {
  role: 'bin',
  metadata: { binKey },
  accumulate: { max: 12 },
  timeout: '4h',
});
if (bin === null) return cancelled();
ship(bin.$accumulated.map((item) => item.itemKey), bin.$trigger);
```

Requires hotmesh 0.29.0+. `conditional` accepts the same `accumulate` field and returns `T | false | null`; `partialOnTimeout: true` on a `batch` wait likewise makes the timer deliver the filled items with `$trigger: 'timeout'`, `wakeOnFlag: true` makes a flag on a pending key deliver them with `$flags` and `$trigger: 'flag'` (hotmesh 0.31.3+), and `wakeOnFill: true` (or a list of keys) makes a fill deliver them with `$filled`, `$filledAt`, `$filledBy` and `$trigger: 'fill'` (hotmesh 0.32.0+). See [Creating Escalations](../../hitl/escalation.md#open-accumulation--items-arrive-over-time).

### Two-step form

Create the escalation first (e.g. to enrich routing metadata), then wait:

```typescript
import { conditional } from '@hotmeshio/long-tail';

export async function myWorkflow(envelope: LTEnvelope) {
  const signalId = `approval-${Durable.workflow.workflowId}`;

  // Create escalation with signal_id in metadata
  await activities.ltCreateEscalation({
    type: 'approval',
    role: 'reviewer',
    workflow_id: Durable.workflow.workflowId,
    workflow_type: 'myWorkflow',
    task_queue: 'my-queue',
    metadata: {
      signal_id: signalId,
      form_schema: {
        properties: {
          approved: { type: 'boolean', default: false },
          notes: { type: 'string', default: '' },
        },
      },
    },
    envelope: JSON.stringify(envelope),
  });

  // Pause — dashboard signals on resolve
  const decision = await conditional<{ approved: boolean; notes: string }>(signalId);

  if (!decision) {
    // null = cancelled, false = timeout
    return { type: 'return' as const, data: { cancelled: true } };
  }
  // decision is clean: { approved: true, notes: "..." }
  // $escalation_id was stripped and the escalation was resolved via durable activity
}
```

**How it works:**

1. The workflow creates an escalation with `metadata.signal_id` pointing to its own signal key
2. The workflow calls `conditional(signalId)` and pauses
3. A reviewer claims and resolves the escalation in the dashboard
4. The resolve API injects `$escalation_id` into the payload and signals the workflow
5. `conditional` receives the signal, strips `$escalation_id`, calls `ltResolveEscalation` as a durable activity, and returns the clean payload

The escalation resolution happens inside the workflow as a durable activity — crash-safe and transactional within the workflow's execution context.

If you use raw `Durable.workflow.condition()` instead, the `$escalation_id` field will be present in the payload and you are responsible for resolving the escalation yourself.

---

## Resolver form schemas

When a reviewer claims an escalation in the dashboard, a typed form is rendered instead of a raw JSON editor — if a schema is available. There are two ways to provide one:

**Option 1 — Role `form_schema` (versioned):** The escalation form is owned by the target role as a versioned `form_schema`. A workflow pins a version through `conditional`'s `schemaVersion`; unpinned escalations resolve against the role's latest. Fields may carry `x-lt-bind` to map a form value to a path in the resolver payload. The deprecated workflow-config `resolver_schema` remains only as a legacy fallback.

**Option 2: a form embedded on the row (dynamic).** Embed a full form when it depends on context the role cannot know: `conditional()`'s `formSchema` field, or `envelope.form_schema` on create. It is stored in the unindexed envelope and overrides the role's form. `metadata.form_schema` works as it always has and wins when a row carries both.

### Schema shape

```typescript
{
  properties: {
    fieldName: {
      type: 'string',         // inferred from default value at runtime
      default: 'initial',     // pre-fills the form field
      description: 'Helper',  // text below the label
      enum: ['a', 'b'],       // renders a dropdown select
      format: 'password',     // masks input; stored as 15-min ephemeral token
    },
  },
}
```

### Field rendering by type

| Default value | Renders as |
|--------------|------------|
| `boolean` | Checkbox |
| `number` | Number input |
| `string` (short) | Text input |
| `string` (>80 chars) | Textarea |
| `string` + `enum` | Dropdown |
| `string` + `format: "password"` | Password input (ephemeral token on resolve) |
| `object` | Nested section with recursive fields |
| `array` | Read-only tag list |

### Hidden fields

Keys prefixed with `_` are stored in the payload but hidden from the form. `_form_schema` is reserved for round-trip schema access.

### Priority

The form is resolved by precedence: a form embedded on the row (`metadata.form_schema`, then `envelope.form_schema`) > the role's `form_schema` (resolved to the escalation's pinned `metadata.schema_version`, or the role's latest when unpinned) > the deprecated workflow-config `resolver_schema` legacy fallback.

---

## releaseExpired

Release all escalation claims past their `assigned_until` deadline.

```typescript
const result = await lt.escalations.releaseExpired();
```

**Parameters:** None (pass `{}` or `undefined`).

**Returns:** `LTApiResult<{ released: number }>`

**Auth:** Not required

---

## updatePriority

Update priority for one or more escalations.

```typescript
const result = await lt.escalations.updatePriority({
  ids: ['esc_1', 'esc_2'],
  priority: 1,
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `ids` | `string[]` | Yes | Array of escalation UUIDs |
| `priority` | `number` | Yes | New priority (1=critical, 2=high, 3=medium, 4=low) |

**Returns:** `LTApiResult<{ updated: number }>`

**Auth:** Required

---

## bulkClaim

Claim multiple escalations at once for the authenticated user.

```typescript
const result = await lt.escalations.bulkClaim({
  ids: ['esc_1', 'esc_2'],
  durationMinutes: 60,
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `ids` | `string[]` | Yes | Array of escalation UUIDs |
| `durationMinutes` | `number` | No | Claim duration (default: 30) |

**Returns:** `LTApiResult<{ claimed, skipped }>`

**Auth:** Required

---

## bulkAssign

Assign multiple escalations to a specific user.

```typescript
const result = await lt.escalations.bulkAssign({
  ids: ['esc_1', 'esc_2'],
  targetUserId: 'user_456',
  durationMinutes: 60,
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `ids` | `string[]` | Yes | Array of escalation UUIDs |
| `targetUserId` | `string` | Yes | User to assign to |
| `durationMinutes` | `number` | No | Assignment duration (default: 30) |

**Returns:** `LTApiResult<{ assigned, skipped }>`

**Auth:** Required

---

## bulkEscalate

Route multiple escalations to a different role.

```typescript
const result = await lt.escalations.bulkEscalate({
  ids: ['esc_1', 'esc_2'],
  targetRole: 'senior-reviewer',
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `ids` | `string[]` | Yes | Array of escalation UUIDs |
| `targetRole` | `string` | Yes | Destination role |

**Returns:** `LTApiResult<{ updated: number }>`

**Auth:** Required

---

## bulkTriage

Trigger AI triage for multiple escalations.

Resolves each escalation and starts a triage workflow that uses MCP tools to analyze and potentially auto-resolve the issue.

Rows backing a live `condition()` waiter (`signal_key` set) stay `pending` and are excluded from `triaged` — their resolution must carry the workflow's wake, which only the targeted `resolve` delivers. Settle those individually with `resolve` or `cancel`.

```typescript
const result = await lt.escalations.bulkTriage({
  ids: ['esc_1', 'esc_2'],
  hint: 'Check if the content violates policy section 3.2',
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `ids` | `string[]` | Yes | Array of escalation UUIDs |
| `hint` | `string` | No | Natural-language guidance for the triage AI |

**Returns:** `LTApiResult<{ triaged, workflows }>`

**Auth:** Required

---

## cancel

Permanently cancel a pending or claimed escalation. The workflow waiting on `conditional` receives `null`.

```typescript
const result = await lt.escalations.cancel({ id: 'esc_123' });
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Escalation UUID |

**Returns:** `LTApiResult<{ escalation }>` — 404 if not found, 409 if already terminal.

**Auth:** Required. Write access to the escalation's role; a member with self-only write access may cancel only an escalation assigned to them.

---

## bulkCancel

Cancel multiple escalations at once. Skips any already in a terminal state.

```typescript
const result = await lt.escalations.bulkCancel({
  ids: ['esc_1', 'esc_2'],
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `ids` | `string[]` | Yes | Array of escalation UUIDs |

**Returns:** `LTApiResult<{ cancelled: number; skipped: number }>`

**Auth:** Required (admin or superadmin for the escalation roles)

---

## findByMetadata

Find escalations by a metadata key-value pair. Uses JSONB containment backed by a GIN index.

```typescript
const result = await lt.escalations.findByMetadata({
  key: 'orderId',
  value: 'order-123',
  status: 'pending',
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `key` | `string` | Yes | Metadata field name |
| `value` | `string` | Yes | Metadata field value |
| `status` | `string` | No | Filter by status |
| `limit` | `number` | No | Max results (default: 50) |
| `offset` | `number` | No | Pagination offset |

**Returns:** `LTApiResult<{ escalations, total }>`

**Auth:** Required (RBAC-scoped to visible roles)

---

## claimByMetadata

Find and claim an escalation by metadata key-value pair in one atomic call. RBAC is enforced in the SQL WHERE clause.

```typescript
const result = await lt.escalations.claimByMetadata({
  key: 'orderId',
  value: 'order-123',
  durationMinutes: 30,
  assignee: 'jane.doe',
  metadata: { claimedBy: 'jimbo', station: 'scanning' },
  provisionIfAbsent: {
    displayName: 'Jane Doe',
    email: 'jane@example.com',
    roles: [{ role: 'station-operator', type: 'member' }],
  },
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `key` | `string` | Yes | Metadata field name |
| `value` | `string` | Yes | Metadata field value |
| `durationMinutes` | `number` | No | Claim duration (default: 30) |
| `assignee` | `string` | No | Claim as a Long Tail user (resolved via `getUserByExternalId`) |
| `metadata` | `object` | No | Merge into escalation metadata (single atomic SQL call with the claim) |
| `provisionIfAbsent` | `object` | No | JIT-provision the assignee if they don't exist or lack the required role (superadmin only) |

`provisionIfAbsent` accepts `{ displayName?, email?, roles?: [{ role, type?, read_scope?, write_scope? }] }`. Each role entry forwards the optional work-surface scope fields `read_scope` (`self` or `all`, default `all`) and `write_scope` (`none`, `self`, or `all`, default `all`), subject to the **write ⊆ read** constraint; scope is ignored for `admin`/`superadmin`. To JIT-provision a one-time user who sees and acts on exactly the item being claimed, provision them `read_scope: 'self'` + `write_scope: 'self'`. Only callers with global escalation access can use this flag. The happy path (user exists, has role) adds zero extra queries.

**Returns:** `LTApiResult<{ escalation, isExtension }>` -- 404 if no match, 409 if already claimed.

**Auth:** Required

---

## resolveByMetadata

Find and resolve an escalation by metadata key-value pair. Single atomic query with signal guard.

If the escalation has `metadata.signal_id` (created by `conditional`), the endpoint signals the running workflow instead of resolving directly in the DB. `conditional` receives the signal and resolves the escalation durably inside the workflow. This preserves the same transactional integrity as the standard resolve-by-ID path.

```typescript
// Non-signal escalation → resolved atomically
const result = await lt.escalations.resolveByMetadata({
  key: 'orderId',
  value: 'order-123',
  resolverPayload: { approved: true },
});
// result.data.escalation.status === 'resolved'

// Signal-backed escalation → workflow signaled
const result = await lt.escalations.resolveByMetadata({
  key: 'orderId',
  value: 'order-123',
  resolverPayload: { approved: true },
});
// result.data.signaled === true, result.data.workflowId === '...'
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `key` | `string` | Yes | Metadata field name |
| `value` | `string` | Yes | Metadata field value |
| `resolverPayload` | `object` | Yes | Resolution data passed to the workflow |
| `assignee` | `string` | No | Resolve as a Long Tail user (resolved via `getUserByExternalId`) |
| `metadata` | `object` | No | Merge into escalation metadata before resolving |

**Returns:** `LTApiResult<{ escalation }>` for non-signal, `LTApiResult<{ signaled, escalationId, workflowId }>` for signal-backed. 404 if no match.

**Auth:** Required

## resolveBatchItem / resolveBatchItemBySignalKey / resolveBatchItemByMetadata

Submit ONE declared item of a batch escalation (`conditional` with `batch: [...]`). Interim items return `{ outcome: 'accepted', remaining, escalationId }`; the LAST item returns `{ outcome: 'completed', remaining: 0, signaled, escalationId, workflowId }` and the waiting workflow resumes with the full collection. See [Resolution — Batch items](../../hitl/resolution.md#batch-items).

```typescript
await lt.escalations.resolveBatchItem({ id, itemKey: 'weld', resolverPayload: { ok: true }, metadata?, assertClaim? });
await lt.escalations.resolveBatchItemBySignalKey({ signalKey, itemKey, resolverPayload, metadata? });
await lt.escalations.resolveBatchItemByMetadata({ key, value, itemKey, resolverPayload, metadata?, restrictRoles? });
```

**Returns:** `LTApiResult<{ outcome, remaining, escalationId, signaled?, workflowId? }>`. 409 on a duplicate item, 400 on an undeclared key or a non-batch row. Each fill records the caller under `envelope.batch_filled_by[itemKey]`.

**Auth:** Required

## flagBatchItem / unflagBatchItem

Flag ONE pending key of a batch escalation (for example, `Missing`), or clear its flag. The flag lands in `envelope.batch_flags[itemKey]` with the caller as its actor; the key stays pending and still fills. A wait declared with `wakeOnFlag: true` ends on the flag, and the workflow wakes with the items so far, `$flags` and `$trigger: 'flag'`.

```typescript
await lt.escalations.flagBatchItem({ id, itemKey: '00812999000011#1', label: 'Missing', payload: { note: 'not on the pallet' } });
await lt.escalations.unflagBatchItem({ id, itemKey: '00812999000011#1' });
```

**Returns:** `LTApiResult<{ outcome: 'flagged' | 'completed' | 'unflagged', itemKey, escalationId, workflowId? }>`. 409 for a key already filled, a key without a flag, or a row no longer pending; 400 for an undeclared key or a non-batch row.

**Auth:** Required

## runRosterAction

Run one action a [roster](../../hitl/x-lt-roster.md#actions) entry offers on a row's form, by pointer: the roster field, the action's index, the entry key, and a key-in's entered code. The server re-reads the action, checks the entry and any `roles` limit, and runs the act as the caller (or as the badged person with `actingToken`).

```typescript
await lt.escalations.runRosterAction({ id: matchingRowId, field: 'shoes', action: 2, entry: '00812999000011#1', code: '812999000011' });
```

**Returns:** the act's own result, or a refusal with `outcome` `needs_badge`, `role_refused`, `not_primed` or `code_mismatch`.

**Auth:** Required

## accumulate / accumulateBySignalKey / accumulateByMetadata

Add ONE item to an open accumulator escalation (`conditionalAccumulator` with `accumulate: {...}`). Interim adds return `accepted` with the count held and slots remaining; the add that reaches `max` returns `completed` and the waiting workflow resumes with the ordered collection, in the same statement. See [Resolution — Accumulator items](../../hitl/resolution.md#accumulator-items).

```typescript
const added = await lt.escalations.accumulate({
  id: binId,
  itemKey: orderId,
  payload: { weight: 2 },
  reciprocal: { id: bagEscalationId },
});
// added.data → { outcome: 'accepted', count: 1, remaining: 11, escalationId,
//                reciprocal: { outcome: 'completed', count: 1, remaining: 0, escalationId, signaled: true } }

await lt.escalations.accumulateBySignalKey({ signalKey, itemKey });
await lt.escalations.accumulateByMetadata({ key: 'binKey', value: binKey, itemKey, restrictRoles: ['bin'] });
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` / `signalKey` / `key` + `value` | `string` | Yes | The container selector, one per method |
| `itemKey` | `string` | Yes | The key the item is held under (1 to 128 characters) |
| `payload` | `object` | No | Stored on the entry and delivered inside `$accumulated`; validates against the container's versioned role form |
| `metadata` | `object` | No | Merge patch for the container metadata, same statement; reserved `accumulate_*` keys rejected |
| `assertClaim` | `boolean` | No | By id only: require the caller's own live claim |
| `reciprocal` | `object` | No | `{ id \| signalKey \| key + value, payload? }`: a second accumulator row written in the same statement, both or neither |
| `restrictRoles` | `string[]` | No | By metadata only: expected queues, intersected with the caller's write scope. The facet selects among pending accumulator rows only; other rows sharing it are never candidates, and none open answers 404 |
| `container` | `{ types?, subtypes?, facets? }` | No | By metadata only: narrows the container to accumulators of these escalation types or subtypes that also carry these facets. The add's own reciprocal row is never its container |
| `initiatedBy` | `string` | No | The `lt_users.id` of the person who caused the add, recorded as the entry's `actor`. Global-access callers only; attribution, never privilege |

**Returns:** `LTApiResult<{ outcome: 'accepted' \| 'completed', count, remaining, escalationId, signaled?, workflowId?, reciprocal? }>`. `remaining` is `null` on an unbounded accumulator. 409 on `Item already held`, `Accumulator is full`, claim blocks, terminal rows, and reciprocal blocks; 400 on a non-accumulator; 404 non-disclosure.

**Auth:** Required

## removeItem / removeItemBySignalKey / removeItemByMetadata

Remove ONE held item from a pending accumulator in one guarded statement. The row stays pending and the waiter never wakes.

```typescript
await lt.escalations.removeItem({ id: binId, itemKey: orderId, reciprocal: { id: bagEscalationId } });
// → { outcome: 'removed', count: 11, escalationId, reciprocal?: { count, escalationId } }
```

Removals take `initiatedBy` too, with the same rules.

**Returns:** `LTApiResult<{ outcome: 'removed', count, escalationId, reciprocal? }>`. 404 `Item not held by this escalation`.

**Auth:** Required

## getItems / getItemsBySignalKey

The held items of an accumulator or batch row in arrival order, by row id or by the `signal_key` the parked workflow knows.

```typescript
const { data } = await lt.escalations.getItems({ id: binId });
const same = await lt.escalations.getItemsBySignalKey({ signalKey: `bin-${binKey}` });
// data → { escalationId, kind: 'accumulate' | 'batch', status, count, max, items: [{ itemKey, payload?, at, actor?, reciprocalId? }], pending? }
```

**Auth:** Required (read access; 404 non-disclosure)

## resolveByIds

Resolve a set of escalations by id in one guarded statement (the set-based sibling of `resolve`). For bookkeeping rows woken collectively — it does not deliver a per-row signal, and the store enforces that: rows backing a live `condition()` waiter (`signal_key` set) stay `pending` and are excluded from the result. Settle waiter rows individually with `resolve`, which carries the wake. RBAC: a scoped caller may only resolve rows whose role they hold.

```typescript
const result = await lt.escalations.resolveByIds({
  ids: ['esc_1', 'esc_2', 'esc_3'],
  resolverPayload: { printerId: 'p-7' },
  metadata: { outcome: 'settled' },
});
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `ids` | `string[]` | Yes | Escalation ids to resolve as one set |
| `resolverPayload` | `Record<string, any>` | Yes | Payload applied to every row |
| `metadata` | `Record<string, any>` | No | Outcome patch merged into each row |

**Returns:** `LTApiResult<{ resolved: number; escalationIds: string[] }>` — only still-`pending` rows are resolved.

## resolveAllOrNone

Atomic bulk resolve with per-row payloads: every listed escalation resolves with its own `resolverPayload` in one SQL statement, or nothing resolves. Rows backing a live `condition()` waiter are first-class — each waiter's wake commits with its resolve, delivering that row's payload as the condition's return value (the same wake contract as `resolve`). Use it for gang handoffs where each member must receive a distinct mandate and a partial batch is unacceptable.

RBAC matches `resolveByIds`: per-item write scope, and any missing or out-of-scope id returns 404 with nothing resolved. `requireClaimed` additionally asserts — inside the same guarded statement — that every row is currently assigned to the caller, closing the window where another principal re-claims a member between the caller's claim and the resolve.

```typescript
const result = await lt.escalations.resolveAllOrNone({
  items: [
    { id: 'esc_left', resolverPayload: { gcodeRef: 'gcode-left', unit: 'left' } },
    { id: 'esc_right', resolverPayload: { gcodeRef: 'gcode-right', unit: 'right' } },
  ],
  metadata: { outcome: 'gang-dispatched' },
  requireClaimed: true,
});

if (result.status === 409) {
  // nothing resolved — result.data.failed names exactly the blocking rows
  // (not-found | already-resolved | already-cancelled | already-expired |
  //  assignee-mismatch | unsupported-resolution-path); re-gang around them
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `items` | `Array<{ id, resolverPayload }>` | Yes | The batch — each row resolves with its own payload. Ids must be unique; max 100 items (`LT_ESCALATION_BULK_RESOLVE_MAX`) |
| `metadata` | `Record<string, any>` | No | Shared outcome patch merged into every row's GIN-indexed metadata |
| `requireClaimed` | `boolean` | No | Assert every row is currently assigned to the caller, inside the atomic statement |

**Returns:** `LTApiResult<{ resolved: number; escalationIds: string[] }>` on success. On 409 the data carries `{ error, failedIds, failed: [{ id, reason }] }` — only the rows that blocked the batch are listed; resolvable members stay pending, untouched.

Rows that resolve through legacy signal routing (`metadata.signal_id` / `metadata.signal_routing`) require the single `resolve` path, which delivers their workflow signal; including one blocks the batch with reason `unsupported-resolution-path`. Password-format fields are redacted per row against that row's embedded form before the payload enters the signal store.

**Auth:** Required

## resolveBySignalKey

Resolve an efficient (atomic) escalation directly by its `signal_key` and resume the waiting workflow in place. For callers that know the deterministic signal id and want to skip the id lookup. RBAC-scoped to the escalation's role.

```typescript
const result = await lt.escalations.resolveBySignalKey({
  signalKey: 'signal-scan-ar-order-42',
  resolverPayload: { approved: true },
});
```

**Returns:** `LTApiResult<{ signaled: true; escalationId; workflowId }>`.

## resolveBatchItem

Submit ONE declared item of a batch escalation (a `conditional` wait created with `batch: [...]` — see [conditional](#conditional-workflow-helper)). One atomic statement: the payload lands in the row's `envelope.batch_items` only while the item key is still pending, the `batch_pending`/`batch_count` facets recompute, and the LAST item resolves the row and wakes the waiting workflow with the full collection.

```typescript
const first = await lt.escalations.resolveBatchItem({
  id: 'esc_123',
  itemKey: 'weld',
  resolverPayload: { ok: true, notes: 'weld complete' },
});
// first.data → { outcome: 'accepted', remaining: 2, escalationId }

const last = await lt.escalations.resolveBatchItem({
  id: 'esc_123',
  itemKey: 'paint',
  resolverPayload: { ok: true },
});
// last.data → { outcome: 'completed', remaining: 0, signaled: true, workflowId }
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Escalation UUID |
| `itemKey` | `string` | Yes | The declared batch key this submission fills |
| `resolverPayload` | `Record<string, any>` | Yes | The item's payload — validated against the same versioned role form as a single-item resolve |
| `metadata` | `Record<string, any>` | No | Outcome patch merged into the row's GIN-indexed metadata in the same fill |
| `assertClaim` | `boolean` | No | Require the caller's own live claim, asserted inside the guarded statement. Fills are claim-agnostic without it — a batch collects contributions from multiple principals |

**Returns:** `LTApiResult<{ outcome: 'accepted', remaining, escalationId }>` on an interim fill, `LTApiResult<{ outcome: 'completed', remaining: 0, signaled, escalationId, workflowId }>` on the completing fill. 409 `duplicate-item` for an already-filled key (safe under webhook retries), 400 for an undeclared key or a non-batch row, 404 if not found, 422 on schema violations.

**Auth:** Required

## resolveBatchItemBySignalKey

Submit one batch item selecting the escalation by its `signal_key` — the deterministic home signal id the waiting workflow parked on. For callers that already own that identity (a child workflow calling home, a webhook): no UUID lookup, no facet duplication. Claim-agnostic and write-scope gated with 404 non-disclosure, mirroring `resolveBySignalKey`.

```typescript
const result = await lt.escalations.resolveBatchItemBySignalKey({
  signalKey: `fanout-home-${parentWorkflowId}`,
  itemKey: 'u1-L',
  resolverPayload: { ok: true },
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `signalKey` | `string` | Yes | The accumulator's `signal_key` (the id passed to `conditional`) |
| `itemKey` | `string` | Yes | The declared batch key this submission fills |
| `resolverPayload` | `Record<string, any>` | Yes | The item's payload |
| `metadata` | `Record<string, any>` | No | Outcome patch merged in the same fill |

**Returns:** same outcome vocabulary as `resolveBatchItem`.

**Auth:** Required

## resolveBatchItemByMetadata

Submit one batch item selecting the escalation by metadata facet — the faceted sibling of `resolveBatchItem`, mirroring `resolveByMetadata`'s selector (highest-priority pending match, RBAC folded into the SQL filter). Roles with `enforce_schema` validate the item against the selected row's own pinned schema before the fill.

```typescript
const result = await lt.escalations.resolveBatchItemByMetadata({
  key: 'orderId',
  value: 'order-123',
  itemKey: 'cut',
  resolverPayload: { ok: true },
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `key` | `string` | Yes | Metadata field name |
| `value` | `string` | Yes | Metadata field value |
| `itemKey` | `string` | Yes | The declared batch key this submission fills |
| `resolverPayload` | `Record<string, any>` | Yes | The item's payload |
| `metadata` | `Record<string, any>` | No | Outcome patch merged in the same fill |
| `restrictRoles` | `string[]` | No | Intersect the caller's write scope with these roles inside the SQL filter |

**Returns:** same outcome vocabulary as `resolveBatchItem`; 404 when no scoped pending row matches; 409 when the selected row went terminal to a concurrent resolution.

**Auth:** Required

## searchByFacets

Item-level faceted search over a single pond `role`, scoped to the caller's role. The faceted-routing read primitive.

```typescript
const result = await lt.escalations.searchByFacets({
  role: 'printer-pool-diabetic',
  status: 'pending',
  available: true,
  facets: { state: 'ready' },
  limit: 50,
});
```

`types` and `subtypes` narrow by the escalation's declared type and subtype (`type = ANY(types)`, `subtype = ANY(subtypes)`); every other `FacetQuery` element applies as documented in [Faceted Routing](../../faceted-routing.md#the-query--facetquery).

**Returns:** `LTApiResult<{ escalations; total }>`.

## claimGroups

Batch-claim complete origin groups (e.g. all units of an order) in priority order over a pond, assigned to the caller. Claims pending rows only, whatever status the query names. RBAC-scoped to the pond role.

```typescript
const result = await lt.escalations.claimGroups({
  query: { role: 'print-farm-diabetic', available: true, facets: { filament: 'pla', size_class: 'standard' } },
  limit: 4,
  durationMinutes: 30,
  sizeFacet: 'order_size',
});
```

**Returns:** `LTApiResult<{ groups }>`.

## claimByFacets

Batch-claim individual rows matching a facet query (`FOR UPDATE SKIP LOCKED`), assigned to the caller. With `allOrNone`, commits only when the full `limit` is acquired. Claims pending rows only, whatever status the query names. RBAC-scoped to the pond role.

```typescript
const result = await lt.escalations.claimByFacets({
  query: { role: 'printer-pool-diabetic', facets: { state: 'ready', filament: 'pla' } },
  limit: 3,
});
```

**Returns:** `LTApiResult<{ claimed }>`.

## aggregateByFacets

Grouped analytics over the escalation intervals — every escalation is one open interval `[created_at, ended_at)`, `ended_at` `NULL` while live. Three measures: **membership** (rows or, with `distinctBy`, distinct entities open at an instant; a past `asOf` reconstructs the live set then), **dwell** (open-seconds per group within a half-open `[from, to)` window, clipped to it), and **resolved** (rows resolved within a window, optionally per UTC `day`, `week` or `month` bucket; requires a role scope). `query.entity` names an entity facet key and scopes to every role declaring it as its `entity_facet` — the entity's system (mutually exclusive with `role`/`roles`); `groupBy.state` groups by the derived state label, each role contributing per its `entity_state_source`.

```typescript
// The printer fleet: how the entities spent the window, one row per state
// (idle, printing, printer-harvest, printer-service)
const result = await lt.escalations.aggregateByFacets({
  query: { entity: 'serialNumber' },
  groupBy: { state: true },
  measure: { kind: 'dwell', window: { from: '2026-08-01T00:00:00Z', to: '2026-08-02T00:00:00Z' } },
});

// The slice: the same bands per model value (p1s vs h2s)
await lt.escalations.aggregateByFacets({
  query: { entity: 'serialNumber' },
  groupBy: { state: true, facets: ['model'] },
  measure: { kind: 'dwell', window: { from: '2026-08-01T00:00:00Z', to: '2026-08-02T00:00:00Z' } },
});

// The trend: weekly review outcomes per extractor version
await lt.escalations.aggregateByFacets({
  query: { role: 'intake-verifier' },
  groupBy: { facets: ['extractor', 'review_outcome'] },
  measure: { kind: 'resolved', window: { from: '2026-10-01T00:00:00Z', to: '2026-11-01T00:00:00Z' }, bucket: 'week' },
});
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `query` | `AnalyticsQuery` | Yes | The filter — `role`/`roles` or `entity`, plus `facets`, `anyOf` (rows carrying ANY of the given facet sets, max 200), `block`, `range`, `exists`, and `prefix` (case-insensitive prefix match on facet values — the locate affordance). `status`/`available`/`jeopardy` and query-level paging are rejected with 400: liveness derives from the interval, `liveStatuses`, and the measure anchor |
| `groupBy` | `FacetGroupBy` | Yes | `columns` (`role`, `subtype`, `status`), `facets` (metadata keys), `state` (derived state label; mutually exclusive with `states[]`). Empty object → one total row |
| `measure` | `AggregateMeasure` | Yes | `{ kind: 'membership', asOf? }`, `{ kind: 'dwell', window }`, or `{ kind: 'resolved', window, bucket? }` |
| `distinctBy` | `string` | No | Membership and resolved: count DISTINCT of this facet (entities, not rows) |
| `states` | `Array<{ name, match }>` | No | Pure labeling: tag each group with the first matching state name |
| `liveStatuses` | `string[]` | No | Statuses considered live (default `['pending']`) |
| `orderBy` / `limit` / `offset` | — | No | Order and page the RESULT groups (capped at `LT_ANALYTICS_MAX_GROUPS`) |

**Returns:** `LTApiResult<{ groups: AggregateRow[]; overflow: boolean }>` — each group carries the grouped keys, `count` or `dwellSeconds`, `bucket` when bucketed, and `sampleCount`. Gate: `read_all` on every role in scope (entity-derived roles included); a roleless filter requires a global principal; counts-only groupings (no `groupBy.facets`) are open to any login while `features.publicPaceBoard` stands. Mirrors `POST /api/escalations/aggregate-by-facets`.

## timelineByFacet

One entity's ordered interval sequence — every escalation the facet appeared in, as `[startedAt, endedAt)` spans with durations, in `created_at` order. Open intervals report `endedAt: null`; gaps are untracked time, preserved. GIN-served containment match — the stored facet value must be a JSON string. Always takes the full read gate (an entity's movement history is item-level disclosure).

```typescript
// One printer's movement across the fleet's queues
const result = await lt.escalations.timelineByFacet({
  facet: { key: 'serialNumber', value: 'PRN-001' },
  query: { entity: 'serialNumber' },
});
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `facet` | `{ key, value }` | Yes | The entity facet to trace |
| `query` | `AnalyticsQuery` | No | Optional extra filter / role scope (or `entity` — the derived system) |
| `window` | `{ from, to }` | No | Only intervals overlapping the window (overlap-filtered, not clipped) |
| `select` | `{ columns?, facets? }` | No | Columns/facets to surface per interval (default: all three columns) |
| `liveStatuses` | `string[]` | No | Statuses considered live (default `['pending']`) |
| `order` | `'asc' \| 'desc'` | No | Interval ordering by start instant (default `asc`); `desc` + `before` pages a long history recent-first |
| `before` | `Date \| string` | No | Strict upper bound on `startedAt` — the "load earlier" cursor |
| `limit` | `integer` | No | Max intervals |

**Returns:** `LTApiResult<{ intervals: TimelineInterval[]; overflow: boolean }>`. Mirrors `POST /api/escalations/timeline-by-facet`.

---

## getStationMetrics

Retrieve per-role throughput and latency metrics for all stations visible to the caller. Used by the Operations view to power the pace chart and station table.

```typescript
const result = await lt.escalations.getStationMetrics({ period: '24h' });
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `period` | `'1h' \| '24h' \| '7d' \| '30d' \| '15m'` | No | Lookback window for resolved/percentile stats (default `'24h'`) |

**Returns:** `LTApiResult<{ stations: StationMetric[] }>`

### StationMetric type

```typescript
interface StationMetricPeriod {
  p99: number | null;   // minutes
  p50: number | null;
  avg: number | null;
  max: number | null;
}

interface StationMetric {
  role: string;
  pending: number;        // currently queued (status = pending and not claimed)
  claimed: number;        // active — claimed and assignment not expired
  resolved: number;       // resolved within the lookback period
  priority_count: number; // pending unclaimed items past the role's age threshold
  throughput_pct: number | null;  // resolved / (target_per_hour × hours) × 100
  wait: StationMetricPeriod;      // queue time: created_at → claimed_at
  work: StationMetricPeriod;      // processing time: claimed_at → resolved_at
}
```

`pending` reflects the live queue depth regardless of period. `claimed`, `resolved`, and both percentile objects use the lookback window. `priority_count` covers pending, unclaimed items whose age exceeds the role's threshold — age from the `priority_facet` metadata timestamp (`created_at` when unset) against `priority_threshold_minutes` (`sla_minutes` when unset); stations with neither threshold always return `0`. `throughput_pct` is `null` when `target_per_hour` is not set.

**Auth:** Same RBAC as `getStats` — callers see only the stations for roles they hold.

## getRelated / getRelatedRows

Read the related sets a role's list schema declares (`x-lt-related`) for list rows, under the caller's read scope. Mirrors `POST /api/escalations/related` and `/related/rows`.

```typescript
const page = await client.escalations.getRelated({ role: 'consolidate', ids: rows.map((r) => r.id) });
// page.data.sets.contents.aggregates['reciprocal.metadata.serviceLevel'][rowId]
//   → { count: 3, splits: { standard: 2, express: 1 } }

const orders = await client.escalations.getRelatedRows({ role: 'consolidate', id: rowId, set: 'contents' });
// orders.data.rows → [{ item: { itemKey, at, reciprocalId }, escalation }]
```

`list` and `listAvailable` take `groupBy` (a metadata key) to page by groups of rows sharing it: the response adds `groups: [{ key, ids }]` and `total` counts groups.

