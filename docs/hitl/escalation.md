# Creating Escalations

## `conditional` — Atomic Pattern

Pass an escalation config to `conditional`. The escalation row, its metadata, and the resume timer all commit inside the workflow's Leg1 checkpoint — one write, crash-safe. The `signal_key` on the row is the resume key: the dashboard resolve endpoint and `POST /api/escalations/resolve-by-signal-key` both resume this job in place, and the `system.escalation.{role}.{id}.created` event fires automatically.

> `conditionLT` is a deprecated alias of `conditional`. Existing code continues to work.

```typescript
import { conditional } from '@hotmeshio/long-tail';

export async function approvalWorkflow(envelope: LTEnvelope) {
  const ctx = Durable.workflow.workflowInfo();
  const signalId = `approval-${ctx.workflowId}`;

  const decision = await conditional<{ approved: boolean; notes?: string }>(signalId, {
    role: 'finance-reviewer',
    type: 'approval',
    subtype: 'budget-request',
    priority: 2,
    description: `${envelope.data.requestId} needs budget approval ($${envelope.data.amount})`,
    metadata: {
      form_schema: {
        title: 'Budget Approval',
        properties: {
          approved: { type: 'boolean', description: 'Approve this request?' },
          notes: { type: 'string', format: 'textarea' },
        },
        required: ['approved'],
      },
    },
    envelope: { data: envelope.data },
    timeout: '72h',   // SLA: resume with false + expire the row if unresolved
  });

  if (decision === false) {
    // SLA timer fired — the row is already status='expired', any late resolve returns already-expired
    return { type: 'return' as const, data: { autoRejected: 'sla' } };
  }
  if (decision === null) {
    // Escalation was cancelled (workflow terminated or explicit cancel)
    return { type: 'return' as const, data: { cancelled: true } };
  }

  if (decision.approved) {
    // ... approved flow ...
  } else {
    // ... rejection flow ...
  }
}
```

`conditional` returns `T | false | null`:
- `T` — the human's resolver payload
- `false` — SLA timeout (omit `timeout` for an open-ended wait)
- `null` — cancellation (workflow terminated or explicit cancel)

### Resolution provenance — `$resolution`

Interactive and webhook resolves deliver the resolver's identity alongside the payload under the reserved `$resolution` key. Declare it in the generic to consume it — the standard pattern for assigning follow-on work to whoever resolved:

```typescript
import type { EscalationResolution } from '@hotmeshio/long-tail';

const decision = await conditional<{
  approved: boolean;
  $resolution?: EscalationResolution;
}>(signalId, { role: 'order-reviewer', metadata: { orderId } });

if (decision && decision.$resolution) {
  const { escalationId, resolvedBy, resolvedByEmail } = decision.$resolution;
  // e.g. claim the follow-on rows for the same person, atomically:
  // POST /api/escalations/bulk-assign { query: {...}, targetUserId: resolvedBy }
}
```

`$resolution` carries `escalationId`, `resolvedBy` (user id), and `resolvedByEmail` when known. It rides the signal only — the stored `resolver_payload` audit column receives the form payload untouched. The same resolve also merges `resolved_by` into the row's GIN-indexed `metadata`, so "who resolved it" is `@>`-queryable without a follow-up read. The `$`-prefixed key namespace is reserved for control data; consumer form fields never collide with it.

### Batch accumulation — one escalation, N contributions

Declare `batch` item keys and the escalation becomes an accumulator: it resolves only when every declared item has been submitted, and the wait resumes with the full collection. Interim submissions are cheap atomic row fills — the workflow never wakes per item, and the collation happens at the escalation boundary.

```typescript
const parts = await conditional<Record<'cut' | 'weld' | 'paint', StationResultV1>>(signalId, {
  role: 'assembly',
  description: `${orderId} needs cut, weld and paint`,
  metadata: { orderId },
  batch: ['cut', 'weld', 'paint'],
  timeout: '24h',   // one SLA covers the whole collection
});
if (parts === false) { /* expired — partially filled items remain on the row for audit */ }
if (parts === null) { /* cancelled */ }
parts.weld; // typed item payload
```

The declaration folds into the row at creation, inside the same Leg1 commit:

- `metadata.batch_pending` — item keys still awaiting submission (`@>`-queryable: `{"batch_pending":["weld"]}` finds rows still missing `weld`)
- `metadata.batch_count` — the remaining count, recomputed from `batch_pending` on every fill
- `metadata.batch_keys` — the immutable declared list (progress = `batch_keys` minus `batch_pending`)
- `envelope.batch_items` — the accumulated `Record<itemKey, payload>` map (payloads are plumbing, so they live on the unindexed envelope; payload keys are caller-owned)
- `envelope.batch_filled_at` — `Record<itemKey, iso8601>`, stamped by the database clock inside each fill statement — the collection timeline as row truth
- `envelope.batch_filled_by` — `Record<itemKey, userId>`, the actor of each fill, written in the same statement (every API fill records its caller)

Items are submitted via `POST /api/escalations/:id/resolve-batch-item`, `POST /api/escalations/resolve-batch-item-by-signal-key` (the deterministic home signal id — no UUID lookup, no facet duplication), or `POST /api/escalations/resolve-batch-item-by-metadata` (see [Resolution — Batch items](resolution.md)). Each item validates against the same versioned role form a single-item resolver gets, `schemaVersion` pins included. Each fill is one guarded statement: the payload lands only while its key is still pending (duplicates return `duplicate-item` untouched), and the LAST fill resolves the row, stores the assembled collection as `resolver_payload`, and wakes this wait — atomically. The completing submission's `$resolution` rides the delivered collection.

`timeout` and cancellation keep their standard semantics (`false` / `null`); a plain resolve on a batch row remains an admin override that resolves the whole row with the payload given. Add `partialOnTimeout: true` (hotmesh 0.29.0+) and the timer instead resumes the wait with the items filled so far plus `$trigger: 'timeout'`, the same value the expired row stores as `resolver_payload`.

A pending key can be flagged (`flagBatchItem`, or a [roster](x-lt-roster.md#actions) action): the flag is stored in `envelope.batch_flags[itemKey]` and the key stays pending. Add `wakeOnFlag: true` (hotmesh 0.31.3+) and a flag ends the wait instead: it resumes with the items filled so far, `$flags` (each flag's `label`, `payload`, `actor` and `at`) and `$trigger: 'flag'`, so the workflow can route the order, for example to a manager.

```typescript
const result = await conditional<Record<string, unknown>>(signalId, {
  role: 'matching', metadata: { orderId }, batch: shoeKeys, wakeOnFlag: true,
});
if (result && result.$trigger === 'flag') return sendToManager(orderId, result.$flags);
```

Add `wakeOnFill: true` (hotmesh 0.32.0+), or a list of keys, and a fill ends the wait so the workflow acts on each item as it lands: the fill resolves the row and the wait resumes with the items so far, `$filled: [itemKey]`, `$filledAt` and `$filledBy` (every filled key's time and actor) and `$trigger: 'fill'`. The workflow parks the next round with every fill carried forward through `filled`, built from `$filledAt` and `$filledBy`; the last key completes as on any batch. The fill answers `woke` with the remaining count.

```typescript
let filled: Record<string, BatchFilledEntry> | undefined;
for (let round = 1; ; round++) {
  const out = await conditional<Record<string, any>>(`receive-${orderId}-${round}`, {
    role: 'receiving', metadata: { orderId, trackingNumbers }, batch: boxKeys, wakeOnFill: true,
    ...(filled ? { filled } : {}),
  });
  if (!out || out.$trigger !== 'fill') return out;          // complete, expired, or cancelled
  await recordReceipt(orderId, out.$filled[0]);             // a proxied activity
  filled = Object.fromEntries(Object.keys(out.$filledAt).map((key) =>
    [key, { payload: out[key], at: out.$filledAt[key], actor: out.$filledBy?.[key] }]));
}
```

Entries already satisfied before the wait begins go in `filled` (hotmesh 0.31.0+), keyed by item key with their `payload`, the `at` they were satisfied (from the source of record, never a clock read in the workflow), and an optional `actor`. The row starts with that progress: those keys are left out of `batch_pending`, their payloads, times, and actors are written beside the rest, and the completing wake delivers them with the collection. Every key in `filled` must be declared in `batch`, and at least one must stay open; a `filled` that covers every key throws, so skip the wait instead.

```typescript
const parts = await conditional<Record<'cut' | 'weld' | 'paint', StationResultV1>>(signalId, {
  role: 'assembly',
  metadata: { orderId },
  batch: ['cut', 'weld', 'paint'],
  filled: { cut: { payload: { station: 'cut-1', ok: true }, at: cutRecord.completedAt, actor: cutRecord.userId } },
});
```

### Open accumulation — items arrive over time

Declare `accumulate` and the escalation becomes an open container: items join it one at a time through `accumulateItem` while the row stays pending, and the wait resumes with the ordered collection when the container is full, when its window closes, or when someone resolves it by hand. A timeout is a delivery, never a failure, so the wait has no `false` branch; `conditionalAccumulator` types that contract.

```typescript
import { conditionalAccumulator } from '@hotmeshio/long-tail';

const bin = await conditionalAccumulator<BagV1, { shippedBy?: string }>(signalId, {
  role: 'bin',
  description: `${binKey} is collecting bags`,
  metadata: { binKey },
  accumulate: { max: 12 },   // count trigger; omit for an unbounded window
  timeout: '4h',             // the window
});
if (bin === null) { /* cancelled */ }
bin.$trigger;      // 'count' | 'timeout' | 'resolve'
bin.$accumulated;  // [{ itemKey, payload?, at, actor?, reciprocalId? }, ...] in arrival order
bin.shippedBy;     // present only when $trigger is 'resolve' (the resolver's payload merges in)
```

`accumulate` takes three dials. `max` is the count trigger; absent, only the timer or a manual resolve ends the wait. `resolveAtMax: false` makes `max` a cap: the last slot answers `accepted`, further adds answer `full`, and the wait still ends by timer or resolve. `unique: false` lets a repeated item key replace its entry in place; the default answers `duplicate-item` and leaves the row untouched.

The declaration folds into the row at creation, inside the same Leg1 commit:

- `metadata.accumulate_count` — items held right now, recomputed in every add and remove
- `metadata.accumulate_max` — the count trigger, or `null` when unbounded
- `metadata.accumulate_keys` — the held item keys (`@>`-queryable: `{"accumulate_keys":["ORD-9"]}` finds the container holding that order)
- `envelope.accumulate_items` — `Record<itemKey, { payload?, at, actor?, reciprocalId? }>`, with `at` stamped by the database clock in the add statement
- `envelope.accumulate_config` — the folded `{ unique, resolveAtMax }`

Items are added via `POST /api/escalations/:id/accumulate`, `POST /api/escalations/accumulate-by-signal-key`, or `POST /api/escalations/accumulate-by-metadata`, removed via the matching `remove-item` forms, and read in arrival order via `GET /api/escalations/:id/items` (see [Resolution — Accumulator items](resolution.md#accumulator-items)). Each add is one guarded statement: the entry lands only while the row is pending and the key is not already held, the facets recompute, and the add that reaches `max` resolves the row, stores `{ $accumulated, $trigger: 'count' }` as `resolver_payload`, and wakes this wait, atomically. When the timer fires first the expiry statement stores and delivers `{ $accumulated, $trigger: 'timeout' }` and the row is `expired`; a manual `resolve` stores and delivers the collection merged with the resolver's payload under `$trigger: 'resolve'`. Cancellation still yields `null` with the held items preserved on the row.

A **reciprocal** add writes two accumulator rows in that same statement, both or neither: the container gains the item, and a second row (the item's own escalation, declared `accumulate: { max: 1 }`) gains the container's id as its item key. Each entry carries the other row's id as `reciprocalId`, so "which bin holds this bag" reads from the bag's row and "which bags are in this bin" from the bin's, both as row truth. A blocked reciprocal (already resolved, full, already holding this container) answers `reciprocal-*` and the container is untouched. The `rollupBin` and `rollupMember` examples show both sides.

`accumulate` and `batch` are mutually exclusive on one wait. The full contract, guarantees, and what is deferred are collected in [Open accumulator](../accumulator.md).

### Row completeness guarantee

Every field of the config — including all `metadata` facets — commits inside the Leg1 checkpoint. A claim-by-metadata router or a version-pinned facet reads a complete row from its first visible moment; there is no window where a row is visible but its metadata is still en route.

### Early-signal buffering

A resolve that races ahead of the `conditional` registration (a fast webhook, or a payload deposited before the workflow starts) is held as a pending signal and delivered when the wait registers — 10 minutes by default; pass `expire` to `signal()` when signaling early on purpose. Fan-out (`Promise.all` over many waits) scales the same way.

---

## Versioned Role Schemas

Every role carries a versioned `form_schema`. Every save that changes it appends an immutable snapshot to `lt_role_schemas` and advances the role's current version. Escalations pin one with `schemaVersion`:

```typescript
const decision = await conditional<{ approved: boolean; lotNumber: string }>(signalId, {
  role: 'reviewer',
  description: instructions,
  schemaVersion: 3,   // renders role schema v3, always, regardless of later edits
});
```

The pin travels as `metadata.schema_version` on the row (GIN-indexed, queryable like any facet). A pin that names a missing version fails at creation with a 400 — it never silently falls through to a different version. Without a pin, the role's latest schema always applies.

Inspect versions:
- `GET /api/roles/:role/schema?version=N`
- `GET /api/roles/:role/schema/versions`
- `lt.roles.getSchema` / `lt.roles.listSchemaVersions`
- `ltc roles schema <role> --version N`
- `get_role_schema` / `list_role_schema_versions` admin MCP tools
- Dashboard: `/admin/roles/:role/schema`

Save a new version: `PATCH /api/roles/:role` with `form_schema` (+ optional `change_summary`), `lt.roles.update`, `ltc roles save-schema <role> --file schema.json`, the `update_role` MCP tool, or the dashboard schema editor.

---

## Form Schema Resolution

The resolver form uses the most specific schema available for each escalation row:

1. **A form embedded on the row**, a full JSON Schema read from `metadata.form_schema` first, then `envelope.form_schema`. Use it when the form depends on context the role cannot know, such as a digital twin's current state.
2. **The role's versioned `form_schema`**: when `metadata.schema_version` is set, the snapshot at that version renders; otherwise the role's latest applies.

The role's versioned form is the default: one schema, stored once, pinned per row. When a row needs its own form, embed it in the envelope with `conditional()`'s `formSchema` field (or `envelope.form_schema` on create). The envelope is not indexed, so the form adds nothing to the metadata index. `metadata.form_schema` keeps working exactly as before and wins when a row carries both.

```typescript
await conditional('send-home-p1s-01', {
  role: 'printer',
  metadata: { machineId: 'p1s-01' },
  formSchema: { properties: { action: { type: 'string', enum: ['send-home', 'pause'] } } },
});
```

---

## Working Examples

The reference examples ship as fully runnable seeds:

- `examples/workflows/rich-form/` — `intake-reviewer` role: two-column layout, ordering, date and email formats, enum, file upload, spans, required fields, `x-lt-bind`, `x-lt-help`
- `examples/workflows/checklist-confirmation/` — `checklist-operator` role: checklist widget with `x-lt-source` driving dynamic items from the envelope
- `examples/workflows/constraint-form/` — `quality-reviewer` role: the reference for all pre-submission guards — hidden required field, dynamic checklist, min/max, pattern, dynamic numeric and string-length bounds

### Simple approval

```typescript
import { conditional } from '@hotmeshio/long-tail';

export async function approveSpendWorkflow(envelope: LTEnvelope) {
  const ctx = Durable.workflow.workflowInfo();

  const decision = await conditional<{ approved: boolean; notes?: string }>(
    `spend-approval-${ctx.workflowId}`,
    {
      role: 'finance-reviewer',
      type: 'approval',
      description: `${envelope.data.vendor} needs spend approval ($${envelope.data.amount})`,
      priority: 2,
      metadata: {
        form_schema: {
          title: 'Spend Approval',
          description: 'Review and approve or reject this spend request.',
          required: ['approved'],
          properties: {
            approved: { type: 'boolean', description: 'Check to approve' },
            notes: { type: 'string', format: 'textarea', description: 'Optional comments' },
          },
        },
      },
      timeout: '48h',
    },
  );

  if (decision === null) return { type: 'return' as const, data: { cancelled: true } };
  if (decision === false) return { type: 'return' as const, data: { timedOut: true } };

  if (decision.approved) {
    await releasePayment(envelope.data);
  } else {
    await notifyRejection(envelope.data, decision.notes);
  }
}
```

### Checklist confirmation

Dynamic checklist where item labels come from the workflow's envelope, not the static schema. Item count and wording vary per escalation without touching the form schema.

```typescript
import { conditional } from '@hotmeshio/long-tail';

export async function stationCheckWorkflow(envelope: LTEnvelope) {
  const ctx = Durable.workflow.workflowInfo();

  const steps = [
    { id: 'step_0', label: 'Verify patient ID matches the order' },
    { id: 'step_1', label: 'Confirm dosage and route of administration' },
    { id: 'step_2', label: 'Sign the dispensing log' },
  ];

  const result = await conditional<{ checks: Record<string, boolean> }>(
    `station-check-${ctx.workflowId}`,
    {
      role: 'station-operator',
      type: 'station-check',
      description: `${envelope.data.stationId} needs its checks`,
      priority: 1,
      envelope: {
        checklist_items: steps,
        formDefaults: {
          checks: Object.fromEntries(steps.map((s) => [s.id, false])),
        },
      },
      metadata: {
        form_schema: {
          title: 'Station Check',
          description: 'Work through each step and confirm completion.',
          required: ['checks'],
          properties: {
            checks: {
              type: 'object',
              'x-lt-widget': 'checklist',
              'x-lt-source': 'envelope.checklist_items',
              description: 'Check each step when complete',
            },
          },
        },
      },
    },
  );

  if (!result) return { type: 'return' as const, data: { cancelled: true } };

  const allClear = Object.values(result.checks).every(Boolean);
  const failed = steps.filter((s) => !result.checks[s.id]).map((s) => s.label);

  if (!allClear) {
    await flagIncomplete({ failed });
  }
}
```
