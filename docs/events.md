# Events

Long Tail publishes structured events when workflows reach milestones. The default adapter uses Socket.IO, which is included in the Express server configuration and works out of the box with no additional infrastructure. The event system is pluggable: register additional adapters at startup to fan out events to NATS, SNS, webhooks, or any other pub/sub system alongside (or instead of) the default Socket.IO transport.

## Configuration via start()

The simplest way to enable event publishing is through the `start()` config:

```typescript
import { start } from '@hotmeshio/long-tail';

// Built-in NATS adapter
await start({
  database: { connectionString: process.env.DATABASE_URL },
  workers: [ ... ],
  events: { nats: { url: 'nats://localhost:4222' } },
});

// The same NATS as Long Tail's messaging, shared with the machine surface
await start({
  database: { connectionString: process.env.DATABASE_URL },
  workers: [ ... ],
  messaging: { nats: { url: 'nats://nats:4222', token: process.env.NATS_TOKEN, ws: { proxy: 'ws://nats:9222' } } },
});

// Custom adapters (multiple supported)
await start({
  database: { connectionString: process.env.DATABASE_URL },
  workers: [ ... ],
  events: { adapters: [new SnsEventAdapter(topicArn), new WebhookEventAdapter(url)] },
});
```

`start()` handles adapter connection and graceful disconnection on shutdown automatically.

## Messaging

Messaging is one connection that Long Tail opens once and shares: events publish over its pub/sub, and the machine surface keeps the line's durable streams in it. NATS is the provider to deploy, and with JetStream enabled on the server it also provides durable streams. `start()` connects it before events and the machine surface, and closes it after both at shutdown. If it cannot connect, startup logs `messaging.provider.connect_failed` and continues, as events always have.

Configure it in one of these ways, in this order of precedence:

| Configuration | Meaning |
|---|---|
| `messaging.provider` | A provider of your own (`LTMessagingProvider`) |
| `messaging.nats` | `{ url, token? \| user? + password?, ws? }`; `ws` is `{ url?, proxy?, token? }` for browsers |
| `messaging.memory` | In process only, for tests and single-process development |
| `LT_MESSAGING=nats` with `LT_NATS_URL`, `LT_NATS_TOKEN` or `LT_NATS_USER` and `LT_NATS_PASSWORD`, `LT_NATS_WS_URL`, `LT_NATS_WS_PROXY` | The same from the environment; `LT_MESSAGING=memory` for in process |
| `events.nats` | The same NATS connection, configured as events have been |

`events.nats` and `messaging.nats` configure the same connection, so an existing `events: { nats: { url, token, wsProxy } }` keeps working as it is. With none of these, Long Tail runs without messaging, events go over Socket.IO, and anything that asks for messaging (`messagingRegistry.pubsub` or `.streams`) throws, naming what to set.

**One server, separate accounts.** A NATS server that only Long Tail and its browsers use needs only a token. When a site's machine broker also connects to it, give each party a NATS account so it reaches only its own subjects. `renderNatsConf` writes such a server's configuration:

| Account | Who logs in | What it reaches |
|---|---|---|
| `LT` | Long Tail; optionally a subscribe-only dashboard user, and a standalone gateway user scoped by `jsPermissions` to its streams and consumer | Everything of Long Tail's, including the durable streams |
| `EDGE_<site>_<line>` (`Machines.edgeAccountFor(line, root)`) | The machine broker's bridge, over MQTT only | Publishing the line's subjects; nothing else. `LT` imports exactly those subjects |
| `SYS` | Monitoring | The server's own |

The edge's subjects reach Long Tail's streams, and nothing of Long Tail's reaches the edge.

## Dashboard Transport Selection

The dashboard auto-detects its event transport via `GET /api/settings`. By default, Socket.IO is reported — it works in-process with no additional infrastructure.

Socket.IO admits any origin until `LT_SOCKET_CORS_ORIGINS` (or `server.socketCorsOrigins`) lists the origins that serve the dashboard; see [Browser Security](security.md#live-updates-socketio).

The connection follows the session. It opens the moment a login lands, whether the person signed in with credentials or arrived through the host's SSO exchange, closes on logout, and presents the token current at each reconnect, so a refreshed token never strands the socket. The footer's event indicator turns green while connected and amber while not; clicking it while amber reloads the page.

For multi-container deployments where the API and workers run as separate processes, set `EVENT_TRANSPORT=nats` to tell the dashboard to connect via NATS WebSocket instead of Socket.IO:

```yaml
# docker-compose.yml
services:
  app:
    environment:
      - EVENT_TRANSPORT=nats
      - NATS_URL=nats://nats:4222
      - NATS_WS_URL=ws://localhost:9222
      - NATS_TOKEN=your-token
```

**Browser access.** The dashboard only subscribes. With the WebSocket proxy (`wsProxy`, so browsers reach NATS through Long Tail at `<basePath>/nats-ws`), `GET /api/nats-credentials` returns a WebSocket URL carrying a short-lived ticket for the signed-in person (`NATS_WS_TICKET_TTL_SECONDS`, default 300) and no NATS credential. The proxy admits only a ticket holder, writes the server's `NATS_TOKEN` into the connection itself, and drops anything the browser tries to publish. When browsers connect to NATS directly, set `NATS_DASHBOARD_TOKEN` to a subscribe-only NATS credential and the route hands that out instead of `NATS_TOKEN`.

**What a browser receives.** Builders (superadmin, or the `engineer` role) receive events whole. Everyone else receives the browser view: escalation events keep their routing fields (`id`, `type`, `subtype`, `status`, `priority`, `role`, `assigned_to`, `assigned_until`, `workflow_id`, `workflow_type`, `origin_id`, `task_id`, `parent_id`, `resolved_at`, `claimed_at`, and the bulk and reassignment fields), and every other event arrives without `data` and `milestones`. Records are read through the scoped API by id, so pages refresh as before; the invoke page reads its own run's result from `GET /api/workflows/:id/result`. The WebSocket proxy applies the view per connection from the ticket's person, and the Socket.IO adapter per socket from the person its authenticator returns (`{ userId }`; an authenticator that returns `true` admits the socket with the browser view). Server-side consumers, such as agent triggers and callbacks, receive events whole.

**Reconnecting.** The dashboard fetches a fresh ticket from `GET /api/nats-credentials` for every connection attempt, through the same client as every API call, so an expired session is refreshed first. After a drop the first retry lands at a random point within `NATS_RECONNECT_SPREAD_MS` (default 5000), so tabs that dropped together after a deploy return gradually; later retries back off with jitter from `NATS_RECONNECT_INITIAL_MS` (default 1000) up to `NATS_RECONNECT_MAX_MS` (default 60000), one attempt at a time. It waits while the tab is hidden, and stops only when the person is signed out; a new sign-in starts it again. On reconnect it reopens every active subscription and refetches the open pages once, spread across the same window. When live updates stay down longer than `NATS_LIVE_NOTICE_AFTER_MS` (default 30000), a "Live updates unavailable" notice appears in the announcement banner row. `GET /api/settings` carries these values as `events.reconnect` (`initialDelayMs`, `maxDelayMs`, `noticeAfterMs`, `spreadMs`).

**Refreshing open pages.** An escalation event refreshes only the cached queries it can change. A list is skipped when the event's queue is outside the list's role filter, when the list is filtered to an assignee the row never touched, or, for people who receive row facets, when a facet filter excludes the row; a list that holds the row always refreshes. Each query refreshes on the lane its shape implies: one record's page on `DETAIL`, queues and job lists on `LIST`, counts and aggregates on `SUMMARY`. A burst gathers for the lane's coalesce window, and the lane flushes at most once per its minimum interval. A query that is still fetching waits for the lane's next window, and navigating away or changing a filter cancels the request in flight. A deployment sets the pacing with `REALTIME_REFRESH_{DETAIL,LIST,SUMMARY}_COALESCE_MS` and `REALTIME_REFRESH_{DETAIL,LIST,SUMMARY}_MIN_INTERVAL_MS` (defaults 300/2000, 500/10000, 1000/10000), turns event refreshes off with `REALTIME_REFRESH_ENABLED=false` (events then mark pages stale and the refresh button reads), and turns on refetch when the window regains focus with `REALTIME_REFETCH_ON_FOCUS=true`. `GET /api/settings` carries these as `events.refresh`.

Both adapters still publish events regardless of `EVENT_TRANSPORT` — the setting only controls what the dashboard listens on. This means server-side event consumers (callbacks, NATS subscribers) work independently of the dashboard transport.

## The event envelope

An event is a tiny **universal envelope** plus a topic-specific **payload** (`data`). Only three fields are universal; everything else is a per-family extension, added by the family that needs it.

### Universal envelope

```typescript
interface LTEventBase {
  id?: string;        // idempotency key — minted by eventRegistry.publish() if omitted
  type: string;       // the subject (system: `system.workflow.{id}.failed`; custom: `app.*`)
  timestamp: string;  // ISO 8601 — stamped by the publisher; ensured by eventRegistry
  source?: string;    // producer tag (optional)
  data?: Record<string, any>; // the payload — topic-specific shape
}
```

`type` and `timestamp` are the only required fields; `id` is minted if the publisher doesn't supply one. A **custom** event (e.g. `app.image.resized` from an MCP tool) is just this base plus `data` — **no workflow fields are injected.**

### Per-family extensions ("the system injects fields by type")

System families declare the fields they populate. Which fields exist is a function of the subject family, not a universal requirement:

| Family | Subject | Adds |
|---|---|---|
| workflow | `system.workflow.{id}.{started\|completed\|failed}` | `workflowId`, `workflowName`, `taskQueue`, `status`; `completed` carries the workflow's returned `data` |
| task | `system.task.{taskId}.{created\|started\|completed\|escalated\|failed}` | + `taskId` |
| escalation | `system.escalation.{role}.{id}.{created\|resolved\|claimed\|released\|cancelled\|reassigned\|expired}` | `escalationId`, `role` (+ workflow context), `status` |
| activity | `system.activity.{wfId}.{activity}.{started\|completed\|failed}` | `activityName` (+ workflow context) |
| milestone | `system.milestone.{wfId}` | `milestones` (+ workflow context) |
| agent | `system.agent.{name}.{started\|completed\|failed\|…}` | `workflowId`=agentId, `workflowName`=agentName |
| knowledge / file | `system.knowledge.{domain}.*` / `system.file.*` | none — payload only |
| retention session | `system.maintenance.retention.session.{id}.{started\|progress\|paused\|resumed\|completed\|cancelled\|failed\|interrupted\|skipped}` | none — `data` is the whole `RetentionSession` |
| retention schedule | `system.maintenance.retention.schedule.{id}.{created\|updated\|deleted\|fired\|disabled}` | none — `data` is the whole `RetentionSchedule` |

`status` is a **per-family vocabulary**, not one global enum: workflow `started|in_progress|running|completed|failed`; task `created|in_progress|completed|needs_intervention|failed`; escalation `pending|claimed|released|resolved|cancelled|expired`.

User-level assignment changes travel as claim state: an admin reassign publishes `claimed` (with `reassigned_from` in the delta) and an unassign publishes `released` (with `released_by`) — `reassigned` names the ROLE move only. Escalation subjects carry the **role** (the queue) as the organizing token. Subscribe to one queue (`system.escalation.{role}.>`), one verb across queues (`system.escalation.*.*.created`), or one item across role hops (`system.escalation.*.{id}.>`). The role token is sanitized to subject-safe characters (`[A-Za-z0-9_-]`); a `reassigned` event publishes under **both** the departing and arriving role so either queue's subscribers observe the move.

#### Escalation `data` — one wire shape

A lifecycle event is a **notification**, not a transport. Its `data` is the **wire-safe projection** of the escalation row — routing/classification scalars plus the metadata **facets** — and never the heavy or sensitive JSON columns. Both publisher families (the service-mediated `crud.ts` path and the engine-mediated SDK hook) build `data` through one definition, `lib/events/escalation-wire.ts`, so the shape is identical regardless of who transitioned the row.

- **Kept:** the scalar columns (an allowlist) and every metadata facet (`orderId`, `serialNumber`, entity keys, `schema_version`, …) — the surface agent triggers filter/map on and the entity/faceted views route by. Verbs add their provenance alongside (`reason`, `released_by`, `resolved_by`, `from_role`/`to_role`).
- **Dropped:** `envelope`, `escalation_payload`, `resolver_payload`, and `metadata.form_schema`. A subscriber needing these fetches the row by id through the authenticated read API — the pub channel is not authenticated.
- **Bulk exception:** `publishBulk*` operate on many rows they don't hold in full; they publish the delta plus `bulk: true` (fetching each row to project would cost one query per row) and let subscribers fetch by id.

Consumers (adapters, the agent trigger registry, input_mapping) type against the broad **`LTEvent`** — the base plus every extension as **optional** — since they can't assume any extension is present. Producers (`lib/events/publish.ts`) construct the precise `LT*Event` family types, all assignable to `LTEvent`.

### Who mints it

`lib/events/publish.ts` holds one typed constructor per family (the central, principled mint). `eventRegistry.publish()` is the dispatch: it guarantees the universals (mints `id`, stamps `timestamp` if absent) and fans out to every adapter. For custom events it leaves the envelope minimal.

A milestone is a name/value pair:

```typescript
interface LTMilestone {
  name: string;
  value: string | number | boolean | Record<string, any>;
}
```

## LTEventAdapter

Adapters implement three methods:

```typescript
interface LTEventAdapter {
  connect(): Promise<void>;
  publish(event: LTEvent): Promise<void>;
  disconnect(): Promise<void>;
}
```

`connect()` is called once during startup. `publish()` is called for each event. `disconnect()` is called during graceful shutdown.

## Event Registry

`eventRegistry` is a singleton that manages adapters and dispatches events. The lifecycle is register, connect, publish, disconnect.

```typescript
import { eventRegistry, NatsEventAdapter } from '@hotmeshio/long-tail';

// 1. Register adapters (before connect)
eventRegistry.register(new NatsEventAdapter());

// 2. Connect all adapters
await eventRegistry.connect();

// ... application runs, events are published automatically ...

// 3. Disconnect during shutdown
await eventRegistry.disconnect();
```

### Behavior

- **Multiple adapters.** Call `register()` more than once to fan out events to several systems simultaneously.
- **Best-effort delivery.** `publish()` uses `Promise.allSettled`. A failure in one adapter does not affect the others and does not throw. Errors are logged.
- **Idempotent connect.** Calling `connect()` a second time is a no-op.
- **`hasAdapters`** returns `true` if at least one adapter is registered. The publishing functions check this flag and short-circuit when no adapters exist.
- **`clear()`** removes all adapters and resets connection state. Intended for test teardown.

## NATS Adapter

The built-in `NatsEventAdapter` publishes events as JSON-encoded strings to NATS subjects.

### Constructor Options

| Option          | Default                                      | Description                      |
|-----------------|----------------------------------------------|----------------------------------|
| `url`           | `process.env.NATS_URL` or `nats://localhost:4222` | NATS server URL             |
| `token`         | `process.env.NATS_TOKEN`                     | NATS token                       |
| `wsUrl`         | `process.env.NATS_WS_URL`                    | Public WebSocket URL for browsers |
| `wsProxy`       |                                              | NATS WebSocket target that Long Tail proxies browsers to |
| `subjectPrefix` | `lt.events`                                  | Prefix for NATS subject names    |
| `messaging`     |                                              | Long Tail's messaging; the adapter publishes over it instead of opening a connection of its own, and skips publishing while it is disconnected |

### Subject Format

Events are published to `{subjectPrefix}.{event.type}`. Every built-in type starts with `system.`:

| Event | Subject |
|---|---|
| Milestone | `lt.events.system.milestone.<workflowId>` |
| Task | `lt.events.system.task.<taskId>.<action>` |
| Escalation | `lt.events.system.escalation.<role>.<escalationId>.<action>` |
| Activity | `lt.events.system.activity.<workflowId>.<activityName>.<action>` |
| Workflow | `lt.events.system.workflow.<workflowId>.<action>` |
| Agent | `lt.events.system.agent.<agentName>.<action>` |
| Knowledge | `lt.events.system.knowledge.<domain>.<action>` |
| File | `lt.events.system.file.<action>` |
| Retention session | `lt.events.system.maintenance.retention.session.<sessionId>.<verb>` |
| Retention schedule | `lt.events.system.maintenance.retention.schedule.<scheduleId>.<verb>` |

A role is written as one subject token: each run of characters other than letters, digits, `_` and `-` becomes `-`. Subscribe to `lt.events.system.escalation.<role>.>` for one role's escalations. The machine surface publishes under `lt.events.machine.` ([machine surface events](#machine-surface-events)).

### Usage

```typescript
import { eventRegistry, NatsEventAdapter } from '@hotmeshio/long-tail';

// Default: connects to nats://localhost:4222, publishes to lt.events.*
eventRegistry.register(new NatsEventAdapter());

// Custom server and prefix
eventRegistry.register(new NatsEventAdapter({
  url: 'nats://nats.prod.internal:4222',
  subjectPrefix: 'myapp.events',
}));

await eventRegistry.connect();
```

On disconnect, the adapter calls `drain()` on the NATS connection, ensuring in-flight publishes complete before closing.

## Callback Adapter

`CallbackEventAdapter` delivers events via registered callbacks. Use it when Long Tail runs as an embedded package and you want event subscriptions without socket.io or NATS.

```typescript
import { eventRegistry, CallbackEventAdapter } from '@hotmeshio/long-tail';

const adapter = new CallbackEventAdapter();
eventRegistry.register(adapter);
await adapter.connect();

// Exact match
const unsub = adapter.on('escalation.claimed', (event) => {
  console.log('claimed:', event.escalationId);
});

// Category wildcard — matches all task.* events
adapter.on('task.*', (event) => { ... });

// Global wildcard
adapter.on('*', (event) => { ... });

// Unsubscribe
unsub();
```

The adapter is registered automatically by `start()`. If you use `createClient()`, the SDK exposes it as `lt.events.on()` — see the [SDK guide](sdk.md) for details.

## In-Memory Adapter

`InMemoryEventAdapter` captures events in an array. It exists for testing.

```typescript
import { eventRegistry, InMemoryEventAdapter } from '@hotmeshio/long-tail';

const adapter = new InMemoryEventAdapter();
eventRegistry.register(adapter);
await eventRegistry.connect();

// ... run a workflow ...

// Inspect captured events
expect(adapter.events).toContainEqual(
  expect.objectContaining({
    type: 'milestone',
    workflowName: 'reviewContent',
  })
);

// Reset between tests
adapter.clear();
```

After each test, call `eventRegistry.clear()` to remove the adapter and reset connection state.

## Custom Adapters

For production, route events to your own pub/sub system.

Implement `LTEventAdapter` to route events to any pub/sub system. The registry handles error isolation, so adapters can throw freely -- failures are caught, logged, and do not propagate.

### Example: SNS

```typescript
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import type { LTEventAdapter, LTEvent } from '@hotmeshio/long-tail';

class SnsEventAdapter implements LTEventAdapter {
  private client: SNSClient;
  private topicArn: string;

  constructor(topicArn: string, region = 'us-east-1') {
    this.topicArn = topicArn;
    this.client = new SNSClient({ region });
  }

  async connect(): Promise<void> {
    // SNS client is ready on construction; nothing to do.
  }

  async publish(event: LTEvent): Promise<void> {
    await this.client.send(
      new PublishCommand({
        TopicArn: this.topicArn,
        Message: JSON.stringify(event),
        MessageAttributes: {
          eventType: {
            DataType: 'String',
            StringValue: event.type,
          },
        },
      }),
    );
  }

  async disconnect(): Promise<void> {
    this.client.destroy();
  }
}
```

### Example: Webhook

```typescript
import type { LTEventAdapter, LTEvent } from '@hotmeshio/long-tail';

class WebhookEventAdapter implements LTEventAdapter {
  constructor(private url: string) {}

  async connect(): Promise<void> {}

  async publish(event: LTEvent): Promise<void> {
    await fetch(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
    });
  }

  async disconnect(): Promise<void> {}
}
```

## Machine surface events

A deployment that declares lines ([machines](machines.md)) publishes three event families under `machine.`, with the site, line and machine written as subject tokens the way roles are.

| Event | Subject | Carries |
|---|---|---|
| Wire | `lt.events.machine.wire.<site>.<line>.<machine\|unknown>.<in\|out>` | One record per message a line's gateway reads (`in`) and per command, snapshot request or receipt it sends (`out`) |
| Log | `lt.events.machine.log.<site>.<line>.<event>` | One per gateway log entry: its level, the event name and its context; `<event>` is the log event without its `machine_gateway.` prefix as one token |
| Line | `lt.events.machine.line.<site>.<line>.<declared\|retired>` | A change to the line registry: the site, line, `source` (`code` or `api`), `version` and `action` |

The wire record is the event's `data`:

```typescript
interface WireEvent {
  type: 'machine.wire'; siteId: string; lineId: string; machineId: string | null; address: string | null;
  direction: 'in' | 'out'; channel: string; topic: string; id: string | null; at: string; retained: boolean;
  kind: 'presence' | 'snapshot' | 'job' | 'alarm' | 'telemetry' | 'report' | 'cmd' | 'reply' | 'receipt' | 'unknown';
  event: string | null;    // job event, alarm action, command op, reply status
  summary: string;         // one line from the kind, the event and the ids the body names
  violations: string[];    // what the contract check found
  actions: { verb: 'claim' | 'accumulate' | 'resolve' | 'create-row' | 'refuse' | 'hold' | 'unmatched' | 'unreadable' | 'ack' | 'none'; rowId?: string; itemKey?: string; detail?: string }[];
  payload?: unknown;       // the raw wire payload
}
```

`actions` is what the gateway did with the message: the verbs it performed on rows with their row ids (`claim`, `accumulate` with its `itemKey`, `resolve`, `create-row`), a verb Long Tail refused (`refuse`), a message held for a person under a strict codec (`hold`), one no row claimed (`unmatched`), one the codec or the planner could not read (`unreadable`), one admitted with nothing to do (`ack`), and `none` with a `detail` for everything else. Telemetry messages are many and join the wire record only with `MACHINE_WIRE_TELEMETRY=on`.

A line event names a line and nothing more: each replica reads the registry row back and follows what the row says, so the row, never the event, decides whether a line runs.

In a browser, builders receive every event whole. Anyone else receives `machine.wire` without `payload`, and `machine.log` and `machine.line` with their type and routing fields only, the same filter escalation events pass through on both the Socket.IO path and the NATS WebSocket proxy. A browser connected straight to a NATS WebSocket listener bypasses that filter, so production runs the proxy.

The dashboard's line page subscribes to `lt.events.machine.wire.<site>.<line>.>`; the Lines index refreshes on `lt.events.machine.line.>` and `lt.events.machine.log.>`. A subscriber on `lt.events.>` sees all three families.

## When Events Fire

Regardless of which adapter receives them, all events originate from three places in the system.

Milestone events are published from three call sites, distinguished by the `source` field:

### 1. Workflow interceptor (`source: 'interceptor'`)

When a workflow returns `{ type: 'return', milestones, data }`, the interceptor's `handleCompletion` function publishes a milestone event before signaling the parent orchestrator. If the workflow is a re-run following an escalation, the interceptor appends two additional milestones -- `escalated: true` and `resolved_by_human: true` -- before publishing.

### 2. Orchestrator activity (`source: 'orchestrator'`)

When the orchestrator completes a task via `ltCompleteTask`, it publishes a milestone event with the task's milestones. This covers orchestrated workflows where the parent orchestrator is responsible for recording task completion.

### 3. Activity interceptor (`source: 'activity'`)

The activity interceptor inspects every activity result. If the result contains a `milestones` array, it publishes a milestone event with `activityName` set. This allows individual activities -- not just entire workflows -- to report progress.

### Delivery Semantics

All three call sites use `publishMilestoneEvent()`, which is fire-and-forget. It returns immediately, never throws, and swallows errors. Events are a non-durable side effect: they are not replayed on workflow recovery. If the process crashes between task completion and event publication, the event is lost. Design downstream consumers accordingly.

## Multi-Container Idempotency

In a multi-container deployment, every container receives every published event. Agent subscriptions that react to events use **deterministic workflow IDs** to ensure exactly-once execution across the fleet. See [Agents: Distributed Safety](agents.md#distributed-safety) for the full mechanism.

Cron schedules use a different approach — HotMesh's `Virtual.cron()` uses internal JetStream consumer groups to elect a single container per tick.

## Related

- [Topic Catalog](topics.md) — persistent registry of known topics with schemas and discovery
- [Agents: Subscriptions](agents.md#subscriptions) — wiring topics to reactive workflows
- [Agents: Distributed Safety](agents.md#distributed-safety) — how deterministic IDs prevent duplicate reactions
- [Topics HTTP API](api/http/topics.md) — REST endpoints for the catalog
- [Topics SDK](api/sdk/topics.md) — `TopicService` programmatic access
