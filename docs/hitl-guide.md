# Human-in-the-Loop (HITL)

Build durable workflows that pause for human input and resume automatically when the human responds. Long-tail handles the full escalation lifecycle — claiming, routing, forms, resolution — so you focus on business logic and form design.

---

## Design Philosophy: The Form Is Data

The escalation is the unit of UI. The **role** decides who sees it, the **schema** decides what they see, the **version** decides which edition renders, and the **scope** decides how much of the queue is theirs. An escalation can be handled by any member of its role — a person working the dashboard or a service account resolving through the API — the role is the contract, not the kind of actor behind it. A workflow that assigns an escalation to a named user with a self-scoped membership produces a just-in-time form, scoped by RBAC — one person, one item, one versioned surface — without a line of frontend code.

This works because the form is data: a JSON Schema stored on the role, versioned in `lt_role_schemas`, snapshotted immutably on every edit, and pinnable per escalation. A schema-driven form is auditable (which edition did the resolver see?), validated by the platform (required, bounds, patterns, conditionals), and rendered consistently. The iframe viewport is the escape hatch for domains that need a fully custom surface — a WebGL editor, a PDF workbench — and it trades all of those platform guarantees for total control. Reach for the schema first; reach for the iframe when the domain demands it.

### Choosing Your Surface

| You need | Use | Doc |
|----------|-----|-----|
| Typed fields, formats, required | Plain JSON Schema | [form.md](hitl/form.md) |
| Input guards (bounds, patterns, dynamic limits) | Validation keywords | [x-lt-validation.md](hitl/x-lt-validation.md) |
| Option lists shared by thousands of rows, cascading selects | Versioned lookups | [lookups.md](hitl/lookups.md) |
| Documents the reviewer reads in place: PDFs and images, signed per reader | Stored files + `document` widget | [files.md](hitl/files.md) |
| Values a model proposed, marked by confidence, with what each was and became | `x-lt-confidence` | [x-lt-confidence.md](hitl/x-lt-confidence.md) |
| Lists: diagnosis codes as pills, order lines as an editable table, evidence quotes, what each item was and became | Lists | [x-lt-lists.md](hitl/x-lt-lists.md) |
| Fields that appear based on another answer | `x-lt-showIf` | [x-lt-show-if.md](hitl/x-lt-show-if.md) |
| Sections, columns, ordering, side-panel help | Layout keywords | [x-lt-layout.md](hitl/x-lt-layout.md) |
| Runtime-driven items, files, signatures, SOP blocks | Widgets | [x-lt-widget.md](hitl/x-lt-widget.md) |
| A role-authored list page — document views, facet tables, entity card boards | List schema | [x-lt-list-schema.md](hitl/x-lt-list-schema.md) |
| Rename the resolve footer, or claim-and-submit in one gesture | Footer tokens | [x-lt-footer.md](hitl/x-lt-footer.md) |
| Block the resolve until embedded work drains, then auto-close when it does | `x-lt-submit-guard` | [x-lt-embed.md](hitl/x-lt-embed.md) |
| Show every member a container expects, check each off as it arrives, and hold the rest of the form until all are accounted for | `x-lt-roster` | [x-lt-roster.md](hitl/x-lt-roster.md) |
| Start another workflow from inside the form, mapped from the record, directly or in a prefilled dialog | `x-lt-invoke` | [x-lt-invoke.md](hitl/x-lt-invoke.md) |
| Fill a field by scanning a container, checked against what the record expects | `x-lt-scan` | [x-lt-scan.md](hitl/x-lt-scan.md) |
| A role's pinned views laid out as named pages of live panels | `portals` on the role | [portal.md](hitl/portal.md) |
| A fully custom UI nothing above can express | Iframe viewport | [iframe.md](hitl/iframe.md) |
| The same rich form for starting a workflow from the Invoke Tool page | `inputSchema` on the worker config | [invoke-form.md](hitl/invoke-form.md) |

---

## Architecture

```
Durable Workflow                  Long-tail Platform              Dashboard
┌─────────────┐                  ┌──────────────────┐            ┌──────────────┐
│ Run logic   │                  │  Create record   │            │  List view   │
│ Hit decision│──escalate───────>│  Route to role   │───event──> │  Detail page │
│ point       │                  │  Persist schema  │            │  Render form │
│ ...pause... │                  │                  │            │  Human edits │
│             │<──signal─────────│  Signal workflow │<──submit── │  Submit      │
│ Resume with │                  │  Mark resolved   │            │              │
│ payload     │                  └──────────────────┘            └──────────────┘
└─────────────┘
```

1. **Workflow escalates** — creates an escalation record with a role, description, and optional form schema
2. **Platform routes** — the escalation appears in the queue of every member of the matching role: people see it in the dashboard, service accounts act on it through the API or MCP tools
3. **Member claims** — a role member claims the work item (soft-lock with TTL)
4. **Member submits** — the form response is sent back as a signal to the paused workflow
5. **Workflow resumes** — continues execution with the resolver payload

---

## What Long-tail Provides

When you author a HITL-backed workflow, the platform handles:

- **Escalation routing** — role-based, priority-ordered work queues
- **Claim/release** — soft-lock with TTL; an extend prompt before expiry, a locked form after, and a resolve guard that rejects stale claims (see [resolution.md](hitl/resolution.md#claim-lifecycle))
- **Real-time updates** — NATS/Socket.IO events push changes to the dashboard instantly
- **Form rendering** — JSON Schema to rich form controls, no frontend code needed
- **Draft persistence** — form edits are saved locally per escalation and restored on return; cleared on submit or cancel
- **Accessible forms** — generated controls carry label association, error announcements, and keyboard-correct locking (see [form.md](hitl/form.md#accessibility))
- **Side panel** — help, AI analysis, metadata, context, and raw-record views beside the form
- **Section state persistence** — collapsed sections remembered across navigation
- **Escalation chains** — role-to-role routing edges that scope programmatic re-routing (API, MCP, CLI)
- **AI triage** — optional auto-resolution for common patterns
- **Credential security** — password fields use ephemeral tokens, never stored in plain text
- **Schema enforcement** — roles with `enforce_schema` validate every resolver payload server-side (dashboard, API, MCP, CLI alike) with the same pass the form runs, rejecting violations as a structured 422 (see [schema-enforcement.md](schema-enforcement.md))
- **Versioned lookups** — escalations reference knowledge entries for their option lists, following the newest edition or pinned to one; the refs grant readers exactly those entries, and cascading selects resolve locally from one batch fetch (see [lookups.md](hitl/lookups.md))
- **Stored files** — escalations name files in storage; readers receive time-limited signed links, stretched to cover their claim, and the `document` widget shows PDFs and images in place (see [files.md](hitl/files.md))
- **Confidence review** — proposed values carry their score's tranche on the field, and every edited value shows what it was, before and after submit (see [x-lt-confidence.md](hitl/x-lt-confidence.md))
- **Telemetry** — trace IDs link escalations to OpenTelemetry traces
- **Bulk operations** — bulk claim, assign, triage, and cancel for queue management
- **Cancellation** — cancel pending escalations from the API or dashboard

You write the workflow and the schema. Everything else is provided.

---

## Section Map

Ordered as a learning path — each file adds one capability to the same form:

| Topic | File |
|-------|------|
| Creating escalations with `conditional`, schema versioning | [escalation.md](hitl/escalation.md) |
| Versioned knowledge lookups, the `lookup.*` domain, cascading selects | [lookups.md](hitl/lookups.md) |
| Stored files, the `file.*` domain, signed links | [files.md](hitl/files.md) |
| Reviewing proposed values by confidence (`x-lt-confidence`) | [x-lt-confidence.md](hitl/x-lt-confidence.md) |
| Field types, formats, required, read-only | [form.md](hitl/form.md) |
| Pre-submission validation guards (min, max, pattern, dynamic bounds) | [x-lt-validation.md](hitl/x-lt-validation.md) |
| Lists: pills, rows, evidence, not stated, item review | [x-lt-lists.md](hitl/x-lt-lists.md) |
| Conditional visibility (`x-lt-showIf`, `x-lt-hide-if-empty`, `x-lt-hidden`) | [x-lt-show-if.md](hitl/x-lt-show-if.md) |
| Layout, ordering, sections, binding, help panel | [x-lt-layout.md](hitl/x-lt-layout.md) |
| Custom widgets (checklist, file upload, code editor, signature, markdown) | [x-lt-widget.md](hitl/x-lt-widget.md) |
| List schema (`active-history`, `active`, `facet-table`, `facet-board` cards) | [x-lt-list-schema.md](hitl/x-lt-list-schema.md) |
| Embedded widgets (`link`, `escalation`, `escalation-list`) and the submit guard | [x-lt-embed.md](hitl/x-lt-embed.md) |
| Rosters of expected members, their states, actions, and the roster guard (`x-lt-roster`) | [x-lt-roster.md](hitl/x-lt-roster.md) |
| Starting a workflow from the form (`x-lt-invoke`) | [x-lt-invoke.md](hitl/x-lt-invoke.md) |
| Scan fields and scan-to-submit (`x-lt-scan`, `x-lt-scan-submit`) | [x-lt-scan.md](hitl/x-lt-scan.md) |
| Pinned views, role default pins, link variables | [pinned-views.md](hitl/pinned-views.md) |
| Role portals: named matrices of pins rendered as pages | [portal.md](hitl/portal.md) |
| Footer labels, claim-and-submit, and the list-driven "start" action | [x-lt-footer.md](hitl/x-lt-footer.md) |
| Iframe viewport protocol | [iframe.md](hitl/iframe.md) |
| Claim lifecycle, resolving from system code, outcome recording, cancellation | [resolution.md](hitl/resolution.md) |
| Open accumulators: the contract, guarantees, and operations for containers that fill over time | [accumulator.md](accumulator.md) |
| Role routing, RBAC, scope, chains | [roles.md](hitl/roles.md) |
| Pinned views, user preferences, role default pins | [pinned-views.md](hitl/pinned-views.md) |
| Design principles, error display, instruction copy, custom stylesheets | [design.md](hitl/design.md) |

---

## Full Vocabulary Quick Reference

| Keyword | Level | Purpose |
|---------|-------|---------|
| `input.*` | domain | The live form values on the Invoke surface (alias of `resolver.*`) for `x-lt-showIf`, `x-lt-help`, and `x-lt-options` |
| `x-lt-widget` | field | Rich control: `file-upload`, `code-editor`, `json`, `signature`, `rich-text`, `markdown`, `checklist`, `attachment` (alias `image`); display-only `link`, `escalation`, `escalation-list`, `invoke` |
| `x-lt-invoke` | field | With `x-lt-widget: "invoke"`: the workflow to start and the `{{domain.path}}` mapping into its payload; `modal` opens the workflow's form prefilled, otherwise the post fires directly and the run reports in place |
| `x-lt-source` | field | Data path for context-driven widgets: `"domain.path"` or an ordered array of paths (first to resolve wins); may embed `{{domain.path}}` interpolation segments |
| `x-lt-require-all` | field | Checklist completion guard — every item must be checked, except items declared `required: false` |
| `x-lt-default-checked` | field | Checklist first-load default — an unanswered field initializes to every item checked (affirm-then-exception); saved answers are never clobbered |
| `x-lt-require-any` | schema | At-least-one guard — each `string[]` group needs a value in one visible member; `0`/`false` count as answers |
| `x-lt-require-sum` | schema | Quantity-group guard — the numeric values of `{ fields, minimum? }` must total at least `minimum` (default 1) |
| `x-lt-language` | field | Syntax hint for the `code-editor` widget |
| `accept` | field | File-type filter for `file-upload` (e.g. `".pdf,.png"`) |
| `x-lt-bind` | field | Path in the resolver payload (e.g. `"customer.email"`) |
| `x-lt-span` | field | Column span in a `two-column` layout (`2` = full width) |
| `x-lt-showIf` | field | Show field when a value is truthy at `domain.path`; prefix `!` to invert; `=VALUE` / `!=VALUE` compare the string form; an array requires every condition |
| `x-lt-hide-if-empty` | field | `true` — suppress the field when its value is null, `""`, `false`, or `0` |
| `x-lt-section` | field | Section group label |
| `x-lt-options` | field | Select options — an inline literal list (`{ value, label }` objects, numbers, booleans), or a `"domain.path"` (or an ordered array of paths, first to resolve wins) resolved from the context; static `enum` wins; `{{domain.path}}` segments make cascading selects; on a list field, the multi-select's options |
| `x-lt-nullable` | field | `true` — a select keeps **Choose…** enabled and picking it submits `null` |
| `items` / `minItems` / `maxItems` | field | Rules for a multi-select or `json` list: `items` validates each entry, the bounds cap the length |
| `propertyNames` / `additionalProperties` | field | Map rules for the `json` editor: an `enum` of allowed keys, and the schema every value must satisfy |
| `x-lt-minimum` | field | Dynamic lower bound — resolves a `"domain.path"` from the escalation context |
| `x-lt-maximum` | field | Dynamic upper bound — resolves a `"domain.path"` from the escalation context |
| `x-lt-min-length` | field | Dynamic minimum string length — resolves a `"domain.path"` |
| `x-lt-max-length` | field | Dynamic maximum string length — resolves a `"domain.path"` |
| `x-lt-pattern-error` | field | Human-readable label for a `pattern` validation failure |
| `x-lt-order` | schema | Field render sequence |
| `x-lt-layout` | schema | `"two-column"` grid layout or `"split"` document pane (form), or `"active-history"` / `"facet-table"` / `"facet-board"` (list) |
| `x-lt-column-group` | field | Pairs consecutive fields in one cell; applies in `two-column` and in the field half of `split` |
| `x-lt-group-by` | schema (list) | `facet-board`: the `"domain.path"` identifying each entity |
| `x-lt-card` | schema (list) | `facet-board`: per-entity card — `{ title, state?, fields? }`; fields accept `format: "age"` |
| `x-lt-help` | schema | Markdown guidance for the side panel's Help view |
| `x-lt-context` | schema | Plain-text fallback for the Help view when `x-lt-help` is absent |
| `x-lt-viewport` | schema | Replace the generated form with a custom iframe UI; `src` is the editor, `onPending` / `onResolved` show the embed at the other stages |
| `x-lt-submit-guard` | schema | Block the resolve while an embedded escalation query returns rows; `autoResolveWhenEmpty` auto-closes the claimed parent once it drains. Enforced isomorphically for `enforce_schema` roles |
| `x-lt-submit-on-claim` | schema | Claiming also resolves the form's seeded defaults in one gesture |
| `x-lt-labels` | schema | Per-target labels for the footer controls (`claim`, `cancel`, `submit`, `release`) |
| `x-lt-transition` | schema | Pause on a wait screen after resolve and hand off to the born-assigned follow-on |
| `x-lt-columns` | schema (list) | Column definitions for `facet-table` layout |
| `x-lt-row-action` | schema (list) | Per-row list action: `claim` / `view`, or `submitOnClaim` to claim, submit, and transition straight from the list |
| `x-lt-active` | schema (list) | Active-item card definition |
| `x-lt-history` | schema (list) | History column definition |
| `format` | field | Input specialization: `password`, `date`, `date-time`, `email`, `uri`, `textarea` |
| `readOnly` | field | Static display |
| `required` | schema | Fields that block submission when empty |
| `title` / `description` | both | Form section header / helper text |
| `minimum` / `maximum` | field | Static numeric bounds — enforced before submission |
| `exclusiveMinimum` / `exclusiveMaximum` | field | Exclusive numeric bounds |
| `minLength` / `maxLength` | field | Static string length bounds |
| `pattern` | field | Regexp guard — enforced before submission |
