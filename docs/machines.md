# Machines

Machines report what they do over MQTT, a steady stream of small messages: a job started, 40% done, an alarm raised, the printer went offline. Long Tail turns that stream into escalations a workflow can wait on. A workflow says which messages matter to it, how long to wait, and when to wake, and it wakes with everything it asked for. New to MQTT? Start with [What is MQTT](mqtt.md).

## Three parts, one job each

| Part | What it is | How long it lives |
|---|---|---|
| **Machines** | Printers, presses, robots and sensors. Each publishes its events to an MQTT broker and reads its commands there | Always connected |
| **The gateway** | The bridge between the broker and Long Tail, one per fleet, declared in the start config. It hears every message the fleet's machines send and sends every command they receive | As long as the server runs; it carries on across restarts |
| **Escalations** | A workflow parks an escalation on a machine's role and waits. The escalation tells the gateway what to listen for, when the wait ends, and what to send. The gateway acts on it, and the workflow wakes when it resolves | As long as the workflow waits: seconds, or days |

Each escalation works like a rule: **event, condition, action**. The events are the machine's messages. The condition says when the wait ends. The action is what the gateway does: send a command, send a job, add an event to the escalation, resolve it. The rule lasts as long as the escalation stays open, then it is gone. The gateway keeps no rules of its own.

```
 machines ──MQTT──▶ broker ──▶ gateway ──▶ escalation on the machine's role ──▶ workflow wakes
                                  ▲                     │
                                  └──── what to hear, ──┘
                                        when to stop,
                                        what to send
```

A workflow that waits a week for a machine survives every restart in that week. The escalation and the events it collected are stored in Postgres, the broker's messages are kept in a durable stream, and the gateway reads both back when it starts. When the condition holds, the workflow wakes with the result and every event it asked to keep.

## Declare the bridge in the start config

The start config declares one fleet for each group of machines that speak the same protocol. A site with Bambu printers and an Acme press line declares two fleets. Each fleet gets its own gateway.

```typescript
import { start, Machines } from '@hotmeshio/long-tail';
import { bambuCodec } from './codecs/bambu';
import { acmeCodec } from './codecs/acme';

const root = process.env.MACHINE_TOPIC_ROOT;

await start({
  // ...database, workers, roles
  machines: {
    fleets: [
      { ...Machines.loadFleet('/etc/fleets/printers.json'), codec: (fleet) => bambuCodec({ root, fleet }), reset: false },
      { ...Machines.loadFleet('/etc/fleets/presses.json'), codec: (fleet) => acmeCodec({ root, fleet }), reset: false },
    ],
  },
});
```

A fleet file names the site, the fleet and its machines:

```json
{
  "siteId": "site-1",
  "fleetId": "printers",
  "roles": { "operator": "print-operator" },
  "machines": [
    { "machineId": "p1s-01", "process": "print", "role": "printer", "address": "01P00A123456789",
      "cycleSec": 5400, "queueDepth": 1, "paceBy": "ready", "requireArtifact": true,
      "attributes": { "model": "P1S", "nozzle": "0.4" } }
  ]
}
```

The **codec** reads the fleet's protocol: it turns each MQTT message into events the gateway understands, and each command into the messages the machines expect. A codec is a function of the fleet, so it is made again whenever a machine joins or changes. See [Codecs](#codecs).

The start config holds only what is true for every workflow: which machines exist, where they are on the wire, the protocol they speak, the roles their escalations land on, and the settings in [Configuration](#configuration), such as the broker's address and certificates. Everything a single workflow wants of a machine, what to listen for, when to stop and what to send, goes on the escalation it parks.

`mqtt` is a peer dependency; install it in the host. Declaring `machines` also opens the dashboard's [Machines](#on-the-dashboard) page.

### Fleet file fields

| Field | Meaning |
|---|---|
| `siteId`, `fleetId` | Topic levels. Every escalation for the fleet carries both as facets |
| `machines[].machineId` | The station: the id escalations, roles and routes name |
| `machines[].role` | The role a machine's escalations are parked on. Default `line-<process>` |
| `machines[].address` | The machine on the wire: its topic level, MQTT client id and certificate name, such as a serial number that stays with the machine. Default `machineId` |
| `machines[].process` | The step it performs |
| `machines[].queueDepth` | Most jobs it is sent or holds at once. Unset: no limit. See [Pacing](#pacing) |
| `machines[].paceBy` | `ready`: it takes a job only after it says it is ready for one. See [Pacing](#pacing) |
| `machines[].requireArtifact` | A job with no job file (url and sha256) is refused before anything is sent |
| `machines[].allowedSoftware` | Software versions the gateway sends work to. A machine reporting another version is refused |
| `machines[].recipes` | Recipe id to the versions it holds. A `changeover` command names one |
| `machines[].cycleSec`, `changeoverSec`, `progressEverySec` | Seconds per job, per recipe change, and between progress reports |
| `machines[].materials`, `measurements`, `faults` | What it consumes, what it measures, and what its fault codes mean |
| `machines[].enabled` | `false` takes it out of service: the gateway neither hears it nor sends it work, and escalations for it wait on its role. It keeps its role and account |
| `machines[].attributes` | Anything you record about it (model, nozzle, bay), as strings, numbers or booleans. Shown on the dashboard and searchable |
| `machines[].line` | The production line it serves, a topic level, and one of the machine's tags. See [Lines and cells](#lines-and-cells) |
| `stage` | Where the fleet stands along its line, for display: lower first |
| `roles.operator` | The role that receives alarms, offline and quiet machines, and failed jobs. Default `line-operator` |
| `roles.quality` | The role that decides what happens to units a machine finished on hold. Default `line-quality` |
| `roles.exit`, `roles.receivers` | Roles of people who take units straight from a machine. Default exit `line-exit` |
| `addressing` | `learned`: a machine with no `address` is bound to the first address that claims its station. See [Learned addresses](#learned-addresses) |
| `reset` | `false`: the start config seeds the fleet once, and machines then join and change at runtime through the API. `true`: every boot writes the start config's fleet over the stored one. A fleet with `reset: false` may start with no machines and fill as they join |
| `governors` | Brokers that govern the fleet, declared beside it. Start config only. See [Governors](#governors) |
| `provision` | The workflow that brings a machine onto the fleet, by its registered name. Start config only. See [Provision a machine](#provision-a-machine) |
| `facets` | Tags every escalation for one of its machines carries as metadata, from the registry, such as `['line', 'cell', 'position']`. See [Keep a machine's facts current](#keep-a-machines-facts-current) |
| `unique` | Tag tuples no two of its machines may share, such as `[['line', 'position']]`. Every write to the fleet is refused that would break one |

Code owns a fleet's `facets` and `unique` rules on every boot, including a fleet the registry owns (`reset: false`), whose machines stay as they joined. A rule the stored machines already break is logged as an error and left out until they are changed.

`start({ machines })` declares each fleet's machine, exit and operator roles unless `roles` already declares them.

### Lines and cells

A fleet is the machines of one kind that speak one protocol, such as a site's printers or its gantry. Fleet and machine are the two things Long Tail runs; everything else about a machine is a tag, including the cell it works in. A machine's tags are its site, its production line (`line`), its process and each of its attributes, so a fleet usually sits on one line, and a fleet whose machines name two lines sits on both. The Machines page filters by any combination of tags: every `line-1` machine across fleets, or every printer across sites.

```typescript
fleets: [
  { siteId: 'site-1', fleetId: 'printers-1', stage: 1, codec, machines: printersOf('line-1') },
  { siteId: 'site-1', fleetId: 'printers-2', stage: 1, codec, machines: printersOf('line-2') },
  { siteId: 'site-1', fleetId: 'gantry', stage: 2, codec, machines: [{ ...gantry1, line: 'line-1' }, { ...gantry2, line: 'line-2' }] },
]
```

### Governors

A governor is a broker declared on the fleet it governs: the same object `start({ brokers })` takes. It runs with the deployment's other [brokers](brokers.md), as the fleet's account unless it names `executeAs`, and the dashboard shows it on the fleet and the fleet on it.

```typescript
{
  siteId: 'site-1', fleetId: 'printers-1', stage: 1, codec, machines,
  governors: [{ name: 'printing-1', roles: ['printing', 'printer'], run: bindPrinters }],
}
```

### Provision a machine

A machine joins a fleet through one workflow the deployment writes: it adds the machine to the fleet (`PUT /api/machines/lines/:siteId/:fleetId/machines/:machineId`) and starts whatever runs beside it, such as a twin. Name it on the fleet as `provision`, and register it as invocable with an input schema:

```typescript
{
  siteId: 'site-1', fleetId: 'printers-1', stage: 1, codec, machines,
  provision: 'provisionMachine',
}
```

The fleet's page then shows **Provision a machine** to anyone who may invoke that workflow. The link opens it on Invoke with `siteId` and `fleetId` filled in, for the fields of the form that take them. The person fills in the rest and starts it. A fleet with no `provision` shows no link, and its machines join through the API.

### Keep a machine's facts current

A machine's facts are its production line, its description and its attributes, such as its cell, position, filament or nozzle. Four rules keep every copy of them true:

1. The registry holds a machine's current facts. Machines search and filters read them.
2. A fleet's `facets` name the tags its machines' escalations carry. Long Tail stamps them from the registry as each escalation is written, and brings the machine's pending escalations up to date when the machine changes. Escalations that have ended keep the values they ended with.
3. A deployment changes a machine with `updateMachine`, at the moment its own work says the facts changed, such as signing a printer back from servicing on another line.
4. A twin reads current facts with `machineOf` when it needs them, in a step.

```typescript
import { Machines } from '@hotmeshio/long-tail';

// PRN-003 is signed back on line-02, at position 1, in the add-on cell
await Machines.updateMachine(surface, 'site-1', 'printer', 'printer-03', {
  line: 'line-02',
  attributes: { set: { position: 1, cell: 'addon' }, remove: ['note'] },
});

const { machine, tags, version } = await Machines.machineOf('site-1', 'printer', 'printer-03');
```

`updateMachine` changes one machine under the fleet's row lock: concurrent changes to the fleet apply one after another, and none is lost. A change that alters nothing writes nothing. The fleet's `unique` rules hold across the change, so a position already taken on the target line is refused and nothing is written. The machine's gateway keeps running, since its address and service state are unchanged. Those change with the whole machine (`putMachine`), and its fleet runs again.

Facets keep their declared types: `position: 1` is a number on every escalation, so a range filter reads it. A tag the fleet names that a machine no longer has is removed from its pending escalations. A value a workflow passes for a key the fleet names is replaced by the registry's. Fleets with no `facets` leave escalations as their writers made them.

A fleet moves a machine to another fleet by removing it and provisioning it on the other.

### The fleet keeps running

The start config seeds each fleet into a registry that every server replica reads (`lt_machine_lines`), with a version that advances on each change. Once a fleet is stored, machines join through its provisioning workflow or the API, and change and leave it from their machine pages, while everything runs. A change to facts alone is taken in place; any other change runs the fleet again on its new definition, and nothing in flight is lost.

For each fleet, one replica leads and runs its gateway; it holds a Postgres advisory lock on its own connection. The other replicas wait on the lock and take over when the leader stops. A new leader reads back every open escalation for the fleet and the events each one holds, then carries on where the last one stopped. A replica that loses its database connection tries again every 5 seconds.

## Wait on a machine

A workflow parks an escalation on the machine's role. The gateway serves it by its type:

| Escalation | Event | Condition | Action |
|---|---|---|---|
| [`machine-watch`](#watch-a-machine) | The machine's events | The watch's `until` | Keep the events the watch asks for; resolve when `until` holds |
| [`machine-command`](#send-a-command) | The machine's reply | A reply arrives | Send the command; resolve with the reply |
| [`handoff`](#send-a-job) | Job events for the units | Every unit has arrived | Send the job; record each step; resolve with the receipt |
| [`machine-hold`](#hold-a-machine) | None | Someone resolves it | Send the machine no work while it is open |

Access follows the role. Parking an escalation on a machine's role takes write access to that role, or a workflow that parks it. The gateway acts as the fleet: one bot account per fleet holds every role the fleet works under, so `assigned_to` and `resolved_by` name the fleet's account. The machine is named on the escalation itself, in metadata (`machineId`, or `toMachine` and `fromMachine` on a handoff) and in the resolver's payload.

### Watch a machine

A `machine-watch` escalation says what to hear and when to wake. The workflow sleeps. The gateway hears every message the machine sends, adds the events the watch takes as items, keeps its running values current, and resolves the escalation when `until` holds.

```typescript
const seen = await conditionalAccumulator<Machines.WatchItem, Machines.WatchResolution>(`print-${printKey}`, {
  ...Machines.machineWatch(Machines.commandTarget(fleet, 'p1s-01'), {
    take: {
      stage:    { key: 'stage:{stage}' },
      progress: { key: 'progress:{step}', step: 10, keep: ['percent', 'remainingSec', 'detail.layer'] },
      alarm:    { key: 'alarm:{alarmId}:{state}', keep: ['code', 'level', 'text'] },
    },
    aggregate: {
      percent:  { from: 'progress.percent', reduce: 'latest' },
      stops:    { from: 'alarm', reduce: 'count', when: { state: 'raised', level: ['stop', 'critical'] } },
      peakBedC: { from: 'progress.detail.bedC', reduce: 'max' },
    },
    until: { any: [{ on: ['finished', 'withdrawn'] }, { is: { alarm: 'raised' } }, { after: '6h' }] },
    max: 40,
  }),
  accumulate: {},
  timeout: '8h',
});
// seen.matched: 'on:finished'
// seen.aggregate: { percent: 100, stops: 0, peakBedC: 61 }
// seen.$accumulated: every stage, progress step and alarm, in order
```

| Part | Says |
|---|---|
| `take` | Which events to keep as items, by kind: each job event (`started`, `progress`, `finished`, `withdrawn`, `arrived`, ...), `stage` (a progress report that names a stage), `alarm`, `presence`. `key` is a template over the event's fields, and a key is added once, so it decides what counts as new. `keep` lists the fields an item holds (all of them when left out). `when` keeps only matching events. `step` sets how far progress moves between items, `MACHINE_PROGRESS_STEP` by default |
| `aggregate` | Running values. `from` is a kind, or a kind and a field (`progress.percent`). `reduce` is `latest`, `first`, `max`, `min`, `count`, `sum`, or a reducer the deployment registered. `when` reads only matching events |
| `until` | When the watch ends, `any` or `all` of: `on`, an event heard after the watch opened (with an optional `when`); `is`, a state that is true now (`alarm: 'raised'` or `'none'`, `presence: 'online'` or `'offline'`, `ready`, `lastEvent`); an aggregate compared (`{ aggregate: 'stops', gte: 1 }` with `gt`, `gte`, `lt`, `lte`, `eq` or `ne`); `after`, a duration (`30s`, `15m`, `6h`, `1d`) |
| `max` | End once this many items are kept |
| `jobId` | Read only this job's events. Alarms and presence still count |

Every event carries its message's fields plus `kind`, `at` and `machineId`. Alarms and presence carry `state` (`raised` or `cleared`, `online` or `offline`).

How a watch runs:

- **It starts from what the gateway knows.** The gateway adds a first item, `seed`: whether the machine is online, its open alarms, whether it is ready, and its last job event. Aggregates that read a state (`latest`, `first`, `max`, `min`) start from the last job event; counts and sums start at nothing. An `is` condition that already holds ends the watch at once.
- **`on` waits for news; `is` reads the present.** `on` holds only for an event heard after the watch opened, so a watch parked right after a job is sent never matches the previous job's `finished`. A watch bound to a job (`jobId`) also reads that job's last event when the machine answered before the watch opened, such as a job refused the moment it was sent. `is` holds whenever the state is true, including the moment the watch opens.
- **The spec and running values stay off the indexed metadata.** `machineWatch()` puts the spec in the escalation's envelope and keeps only the machine's facets (`siteId`, `lineId`, `machineId`) in metadata. An item carries the running values (`aggregate`) whenever they changed, and the resolution returns them. Rows parked with `metadata.watch` and `metadata.aggregate` are read from there.
- **It resolves** with `{ machineId, matched, aggregate }`. `matched` names what held: `on:finished`, `is:alarm=raised`, `aggregate:stops>=1`, `after:6h`, or `max`.
- **A job the machine never took is withdrawn.** When a dispatch ends because the machine refused the job, or went silent and then said it does not hold it, each watch bound to that job reads a `withdrawn` event from the gateway, with `by: 'gateway'`, the handoff's `code` (`dispatch-refused` or `no-reply`) and its `reason`. A watch it ends resolves with `code` and `reason` too, so a workflow waiting on the job moves on at once. A silent machine whose state is unknown may still run the job, so its watches stay open for the real outcome.
- **It survives a restart.** A new leader reads open watches back with their items and running values, so `max` keeps counting and nothing is seeded twice. `after` counts from when the watch was parked. A `latest`, `max` or `min` picks up again from the next event. A `count` or `sum` is exact when its events are also kept as items.
- **It stays unclaimed.** The gateway adds items and resolves as the machine without a claim, so anyone on the machine's role can resolve the watch from its form. A workflow that embeds a form (`conditional()`'s `formSchema`) gives that person a vocabulary of their own: the wait returns their payload, with `matched` unset.
- **It stays open as long as it needs to,** as an idle printer's day-long watch does. A watch ends at its `until`, its `max`, the workflow's `timeout`, a person's resolve, or a cancel; on a cancel or timeout the workflow's wait returns `null`.
- **A watch the fleet cannot serve ends at once,** with `{ matched: 'refused', refused: true, reason }`: a field the machines' events do not carry, a reducer nobody registered, a machine not in the fleet, or a role other than the machine's. `machineWatch()` throws on a malformed watch before anything is parked.

Any number of watches may read one machine at once. Each keeps its own items and running values.

A codec that reports more than the standard fields declares them, by kind, as dot paths. Once a kind names any path under a field such as `detail`, a watch may name only those paths, so a misspelled field is refused rather than read as empty:

```typescript
const codec: LineCodec = { /* ... */ vocabulary: { progress: ['detail.layer', 'detail.layers', 'detail.bedC', 'detail.nozzleC'] } };
```

A reducer beyond the built-ins is code the deployment registers in the start config, and a watch names it:

```typescript
machines: { fleets, reducers: { nozzleDrift: (prev, value, event) => Math.max(Number(prev ?? 0), Math.abs(Number(value) - event.detail.nozzleTargetC)) } }
// aggregate: { drift: { from: 'progress.detail.nozzleC', reduce: 'nozzleDrift' } }
```

### Send a command

A `machine-command` escalation asks a machine to do something and waits for its answer: `start`, `stop`, `pause`, `resume`, `changeover`, `cancel` (with `args.jobId`), `snapshot`, or a command of the machine's own that its codec declares.

```typescript
const reply = await conditional<Machines.CommandResolution>(`changeover-${orderId}`, {
  ...Machines.commandRow(Machines.commandTarget(fleet, 'press-01'), 'changeover', { recipe: { id: 'RCP-BOND-B', version: '1' } }),
  timeout: '10m',
});
// { accepted: true, machineId: 'press-01', op: 'changeover', status: 'accepted', reason: 'changing over to RCP-BOND-B v1' }
```

The gateway sends the command and resolves the escalation with the reply, which names the machine that gave it:

| `status` | Meaning |
|---|---|
| `accepted` | The machine took the command |
| `completed` | The machine finished a command it first accepted as `preparing` |
| `refused`, `failed` | The machine said no. Its reason is in `reason`, and `code` holds its structured code when it sent one |
| `no-reply` | No reply after every attempt. The command expired, so a copy that reaches the machine later is refused, never run |
| `unsupported` | Not a command this machine has, or arguments that fail the command's schema. Nothing was sent |
| `sent` | A command the machine never answers. Sent once; nothing to wait for |

`accepted` is true for `accepted` and `completed`. A reply's `data`, such as a value the machine read, is on the resolution.

A reply with `preparing: true` means the machine took the command and will say more under the same `cmdId`. The escalation resolves with the later reply, or with the first one if nothing follows within the command's `settleMs`. `stop` with `args.jobId` stops that job at a safe point and holds its units; without it, the machine finishes the current unit and takes no more. A `snapshot` command resolves with the reply, and the machine's snapshot follows on its own topic.

A command that is still open when a new leader takes the fleet is sent again under the same `cmdId`, so the machine answers it without running it twice.

### Send a job

A `handoff` escalation sends a job to a machine and waits until its units arrive. It names the units, the job file and the recipe:

| Facet | Meaning |
|---|---|
| `siteId`, `fleetId` | The fleet; a gateway acts only on its own fleet's escalations |
| `toMachine`, `fromMachine` | The machine that receives the units, and the machine they come from (null when they enter from outside) |
| `units` | `[{ unitId, carrierId, artifact?, artifacts?, parameters?, refs? }]`: the units that move together. A unit's `artifact` is its own file, `{ url, sha256 }` |
| `jobId`, `senderJobId` | The receiver's job and the sender's |
| `recipeId`, `recipeVersion`, `process` | What the receiver runs |
| `artifactUrl`, `artifactSha256` | The job file |
| `parameters` | Settings sent to the machine as given |
| `refs` | Your references for the job, `{ orderId: 'ORD-9' }`, sent with it and searchable on the escalation: `GET /escalations?facets={"refs":{"orderId":"ORD-9"}}` |
| `attempt` | Retry number |
| `exit` | `finish`, on a step with no receiving machine: the sender's finish ends the escalation |
| `watch` | The events to keep while the job runs, as a watch's `take` and `aggregate` (below) |

The gateway sends the job to `toMachine` when the escalation is parked, and claims it as that machine once the machine accepts. It adds each unit's release by the sender and each arrival at the receiver as items, and resolves as the receiver once every unit has arrived:

```typescript
{ received: true, receiver: 'cut-01', units: ['U1', 'U2'] }
```

To keep the job's progress on the same escalation, give it a watch in its envelope (`envelope.watch`). The gateway reads the machine's events for that job and adds the ones the watch takes. `Machines.lifecycleTake(step)` takes the job's start, each progress step, each named stage, and every alarm raised and cleared while it runs:

```typescript
metadata: { ...facets },
envelope: {
  watch: {
    take: Machines.lifecycleTake(25),   // started:U1, progress:U1:25, stage:U1:heating, alarm:A-7:raised:<at>, alarm:A-7:cleared:<at>
    aggregate: { percent: { from: 'progress.percent', reduce: 'latest' }, peakBedC: { from: 'progress.detail.bedC', reduce: 'max' } },
  },
},
```

The job still ends when its units arrive, so this watch has no `until` or `max`. A watch the fleet cannot serve adds one `watch-refused` item with the reason, and the job carries on.

When the job ends without a receipt, the escalation resolves `{ received: false, errorCode, unitId?, result?, reason?, detail, code? }`. `detail` is text for a person; `code` is the machine's own code, for a workflow to branch on:

| `errorCode` | Cause |
|---|---|
| `dispatch-refused` | The machine refused the job (mode, recipe, queue, file), or it needs a job file and the escalation has none |
| `dispatch-failed` | The machine accepted the job, then could not prepare it |
| `no-reply` | No reply after every attempt, and the machine's snapshot does not list the job. The job is cancelled, so a copy that reaches the machine later never runs |
| `software-unsupported` | The machine runs a version the fleet does not allow |
| `sender-rejected` | The sender finished a unit as reject, hold, scrap or rework; `result` says which |
| `jam`, `incomplete-handshake`, `carrier-mismatch`, `unreadable-id` | The move between machines failed |
| `withdrawn` | The receiver gave the job back |

A job that ends with some units missing withdraws only the jobs whose units never reached the receiver. A job already under way stays; stopping it takes a `cancel` command. `Machines.handoffProgress(units, items)` reads where the units stand: `{ released, arrived, missing }`. `Machines.handoffDecisions(errorCode)` gives the choices a person can make on a failed job: `retry`, `manual` or `scrap`, and for units finished on hold, `release`, `rework` or `scrap`.

When a machine finishes a unit, the gateway merges two facets into the escalation in the same statement: `trace`, one entry per unit with the machine, job, result and the material lots it used, and `lots`, every lot used. The escalations that used a lot are one query: `GET /escalations?facets={"lots":["LOT-7"]}`.

A job escalation parked on a person's role is resolved from the dashboard instead. A workflow can mix machines and people in one sequence of jobs and never tell them apart.

### Hold a machine

A `machine-hold` escalation keeps every job from its machine while it is open, whatever its queue depth: a plate swap, a cleaning, an inspection. Jobs for the machine wait on its role, and the oldest goes once the hold is resolved, cancelled or expires.

A workflow parks the hold from an activity under a signal key, carries on, and resolves it by that key when the machine may work again:

```typescript
const hold = Machines.holdRow(Machines.commandTarget(fleet, 'p1s-01'), 'plate PL-7 is off; no work until a blank plate is set');
await lt.escalations.create({ ...hold, signal_key: `plate-swap:p1s-01:${plateId}` });
// ...a blank plate is set
await lt.escalations.resolveBySignalKey({ signalKey: `plate-swap:p1s-01:${plateId}`, resolverPayload: { released: true } });
```

A hold takes effect once the gateway sees it, a few milliseconds after it is parked. A job already sent stands, so a workflow that needs the machine idle waits for its current job to end. The dashboard shows the hold's reason and marks the machine as needing attention.

### Pacing

A machine with a `queueDepth` is sent no more jobs than that at once. Further jobs wait on its role, unclaimed, the way work waits for a busy person, and the oldest goes out when the machine has room. A machine's load is every job it was sent or still holds, and the gateway reads it back on taking the fleet, so pacing survives a restart.

A machine declared `paceBy: 'ready'` asks for its work: it is sent one job each time it says it is ready, by a `ready` message or a snapshot with `ready: true`. Each ready is kept as a `machine-ready` escalation on the machine's role until a job spends it, so a ready said during a restart still admits one job. `ready: false` withdraws it. A person or workflow can mark a machine ready by hand with `Machines.readyRow(target, 'plate swapped')`.

## A twin follows one machine

A twin is a workflow that follows one machine for as long as it runs. It parks one watch for each state the machine is in, wakes when the state changes, decides the next state, and parks the next watch. Each state's watch is plain data:

```typescript
const PRINTER_WATCH = {
  idling: {
    take: { started: { key: 'started:{jobId}', keep: ['jobId', 'orderRef'] } },
    until: { any: [{ on: 'started' }, { is: { alarm: 'raised' } }, { is: { presence: 'offline' } }, { after: '1d' }] },
  },
  printing: {
    take: { progress: { key: 'progress:{jobId}:{step}', step: 25, keep: ['jobId', 'percent'] } },
    aggregate: { percent: { from: 'progress.percent', reduce: 'latest' } },
    until: { any: [{ on: ['arrived', 'finished', 'withdrawn'] }, { is: { alarm: 'raised' } }, { is: { presence: 'offline' } }] },
  },
  servicing: { until: { any: [{ is: { alarm: 'none' } }, { is: { presence: 'offline' } }] } },
  offline:   { until: { is: { presence: 'online' } } },
};
```

The twin sets each watch's `subtype` to the state, so the dashboard shows the machine's state as the twin sees it. When the twin waits on a person instead, such as a printer that needs service every fifth print, it parks that escalation with `machineState` set to the state and the machine's `siteId`, `fleetId` and `machineId` as facets. The dashboard then shows who the twin is waiting on, and counts it as work for a person.

Another workflow can end a twin's watch with news only it has. A gantry workflow that has taken a finished plate off a printer resolves the printer twin's `unloading` watch with `{ unloaded: true, plateId }`, and the twin reads that payload to choose its next state.

## Escalations the gateway parks for people

Some messages need a person, whether or not a workflow is waiting. The gateway parks these on its own:

| Escalation | Parked when | Resolved when |
|---|---|---|
| `line-alarm` | A machine raises a stopping alarm (critical or emergency), or one it flags `needsPerson` | The machine clears it. If a person resolves it first, the gateway sends the machine `ack-alarm` |
| `machine-offline` | A machine stays offline past `MACHINE_OFFLINE_DEBOUNCE_MS` | The machine is heard again |
| `machine-quiet` | A connected machine sends nothing for `MACHINE_QUIET_MS` | It is heard again |
| `handoff-error` | A machine reports a unit arriving that no open job expects, or a scan that read no id | A person routes the unit |
| `contract-violation` | A codec marked `strict` reads a message that breaks the protocol. The escalation holds the raw message | A person resolves it |
| `machine-request` | A machine asks a question only the host can answer (below) | Someone adds the answer |
| `machine-notice` | A machine reports something to record (below) | Someone records it |
| `machine-request-overdue` | A request or notice is still open after its `withinMs` | The request ends |
| `machine-registration` | In a fleet with learned addresses, two machines claim one station | A person approves or rejects the claim |

Alarm, offline and quiet escalations go to the fleet's operator role. Each is keyed by the machine and the message, so a message heard twice parks one escalation.

### Requests and notices

A machine may ask the host something: which material it was handed, where to place a part, a value only the host knows. Its codec marks that message as a request, and the gateway parks one `machine-request` escalation for it on the machine's role. The escalation holds the message. Whoever decides adds the answer as its `answer` item, from a workflow, an agent, a scan, or the dashboard:

```typescript
const { itemKey, payload } = Machines.answerItem({ accepted: true, lot: 'LOT-7', quantity: 4 });
await lt.escalations.accumulate({ id: requestId, itemKey, payload });
```

The gateway checks the answer against the codec when it is added (an answer the machine cannot receive is refused with 422), sends it to the machine once, and resolves the escalation `{ answered: true, machineId, op, ref, status: 'sent', answeredBy }`.

A message the host must record but not answer, such as material taken off a machine, is marked as a notice. The gateway parks a `machine-notice` escalation, and whoever records it resolves it. Nothing is sent back.

A request or notice can start a workflow the moment it is parked: the codec names the workflow type, and the workflow starts once with `{ rowId, type, siteId, lineId, machineId, op?, ref, event }`. Its id comes from the escalation's id, so a repeated message starts nothing twice. A request with `withinMs` still open after that long parks one `machine-request-overdue` escalation on the operator role.

### Handle a request or notice in place

Many requests have an answer the host can read at once, and many notices only need recording. The codec names a handler on the message (`answer.handle` or `notice.handle`), and the deployment registers it by name:

```typescript
machines: {
  fleets,
  handlers: {
    materialAck: async ({ machineId, ref, event, signal }) => {
      const lot = await lots.current(machineId, { signal });
      return lot ? { answer: { args: { accepted: true, lot } } } : { park: true, reason: 'no lot loaded' };
    },
    plateOut: async ({ ref, event }) => {
      await plates.recordLeft(ref, event);
      return { recorded: true };
    },
  },
}
```

A handler receives `{ kind, siteId, lineId, machineId, ref, op?, noticeKind?, event, signal }` and returns one of:

| Result | Request | Notice |
|---|---|---|
| `{ answer: { args, op? } }` | Sent once as `op` (the request's op by default), naming `ref`. No escalation. | Parks |
| `{ recorded: true }` | Parks | Recorded. No escalation, nothing sent. |
| `{ park: true, reason? }` | Parks | Parks |

Parking is the path without a handler: the escalation, its workflow and its overdue watch, as above. A message also parks when its handler throws, names an op the line cannot send, or runs past `MACHINE_HANDLER_TIMEOUT_MS`. Past that time the handler's `signal` is aborted and anything it returns later is ignored. A handler name nobody registered parks every message that names it and is logged once.

The machine's receipt goes out after the handler returns, or after the parked escalation exists. A message the machine sends again runs its handler again; the answer goes under the same command id each time (`<machineId>:<ref>:answer`), so key any write the handler makes by `ref`.

One fleet's messages are handled one at a time, so a handler holds up every machine on its fleet while it runs. A handler reads and answers. Work that waits on a person or another machine returns `{ park: true }`.

## Codecs

The gateway works in one shared vocabulary of events and commands. A codec translates a fleet's protocol into it:

```typescript
interface LineCodec {
  root: string;
  channels: { events: string[]; telemetry: string[]; commands: string[] };   // MQTT topic filters under each machine
  topicFor?(scope: { siteId?, lineId?, address? }, channel: string): string; // the topic layout
  unitsPerDispatch: number | null;                        // 1: one job per unit
  dispatchOn?: 'created' | 'arrival';                     // when a job goes out
  strict?: boolean;                                       // a broken message goes to a person, never acted on
  snapshotOnStart?: boolean;                              // ask every machine for a snapshot on taking the fleet
  retainedAlarms?: boolean;                               // active alarms stay retained on the broker until they clear
  finishedHandsOff?: boolean;                             // false: a machine's finished hands its unit to no machine handoff
  alarmIds?: 'recurring' | 'occurrence';                  // what an alarm id names
  controlOps?: readonly Op[];                             // the standard commands the machines have
  rowOps?: readonly (string | { op: string; reply?: boolean; args?: JSONSchema; settleMs?: number })[]; // the machines' own commands
  vocabulary?: Record<string, string[]>;                  // fields beyond the standard ones, by kind
  decode(topic: string, payload: string, retained?: boolean): Inspection[];
  encode(ident: MachineIdent, command: MachineCommand): WireMessage[];      // [] when the machines lack the command
  receipt?(ident: MachineIdent, messageIds: string[]): WireMessage[];       // for machines that resend until confirmed
}
```

- **`decode`** reads one MQTT message into events. It may return several, as when a machine reports no arrival and the codec infers one from `started`. It marks a message that asks the host a question with `answer: { op, ref?, role?, withinMs?, workflow? }`, and one to record with `notice: { ref?, role?, kind?, withinMs?, workflow? }`.
- **`encode`** writes one command as the messages the machine expects. It must have no side effects, since answers are checked with a dry run. It returns no messages for a command the machines lack, and the gateway then sends nothing.
- **`rowOps`** declares the machines' own commands. `args` is a JSON Schema a command's arguments must satisfy; the dashboard renders it as a form. `reply: false` marks a command the machines never answer. `settleMs` bounds the wait after a `preparing` reply.
- **`controlOps`** names which standard commands the machines have (`start`, `stop`, `pause`, `resume`, `changeover`, `cancel`). The dashboard's command menu offers only these, `snapshot` and the `rowOps`.
- **`topicFor`** lays out the topics. It begins with `{root}/{site}/{fleet}/`; the broker's access list and the stream subjects follow it.
- **`unitsPerDispatch: 1`** sends one job per unit, claims the escalation once every job is accepted, and cancels the accepted jobs if any is refused.
- **`dispatchOn: 'arrival'`** is for machines that take work only for units they have scanned in: the job goes out once every unit has arrived, with each unit's arrival event.
- **`receipt`** confirms the messages the gateway is done with, for machines that resend a message until it is confirmed. The ids go out in batches of up to 100.
- **`snapshotOnStart: true`** is for machines that keep no retained state: the gateway asks each one for a snapshot when it takes the fleet.
- **`retainedAlarms: true`** says active alarms stay retained until they clear, so a gateway taking the fleet reads them back. Otherwise, the machine's snapshot lists its active alarms.
- **`finishedHandsOff: false`** is for machines whose next hop is not a machine handoff, such as a printer that a gantry need empties. The gateway records the machine's `finished` once and waits for no handoff out of it. By default a `finished` waits for the handoff that carries the unit on.
- **`channels`** names what the gateway hears: over MQTT it subscribes to each machine's `events` and `telemetry` channels on its line, so it never hears the commands it sends on `commands`. A gateway that subscribed to the whole line before removes that subscription from its persistent session.
- **`alarmIds`**: under `recurring` (the default) an alarm id can come back, and each raise time is a new alarm. Under `occurrence` each id names one alarm.

Each command reaches `encode` with `attempt`, `retry` (true when the machine may already have it) and `issuedAt`, the same on every send of one `cmdId`. A protocol with a resend flag sets it from `retry`.

### The generic protocol

`Machines.genericCodec({ root, rowOps? })` speaks a protocol Long Tail defines, for machines you build or program yourself. Its topics are `{root}/{site}/{fleet}/{machine}/{channel}` (root `line/v1` by default), and every message is wrapped in `{ v, id, at, source, body }`:

| Channel | Carries |
|---|---|
| `presence` (retained) | Online and offline, with the software version, a `sessionId` per connection, and on a goodbye the `reason` |
| `snapshot` (retained) | Mode, enabled, jobs and alarms; recipe, counters, software and boot id when the machine keeps them |
| `job` | Per unit: `queued`, `ready`, `arrived`, `bound`, `started`, `progress`, `finished`, `released`, `transfer-failed`, `withdrawn` |
| `alarm/<id>` (retained while active) | Raise, acknowledgement and clear; `needsPerson: true` asks for a person at any level |
| `telemetry` (QoS 0) | Readings |
| `report/<name>` | Production, availability, inventory and other reports |
| `ready` | The machine can take one job now; `ready: false` withdraws it |
| `cmd` / `cmd/reply` | `dispatch`, `cancel`, `start`, `stop`, `pause`, `resume`, `changeover`, `ack-alarm`, `snapshot`; replies `accepted`, `completed`, `refused`, `failed` with a `reason`, an optional `code` and optional `data`. Every command carries a `cmdId` and an expiry |

`examples/workflows/bambu-printer` has a codec for Bambu printers, which host their own broker. `Machines.DeviceBridge` carries each printer's broker onto the site broker: its messages in, its commands out, and a retained presence topic for whether it is reachable ([MQTT](mqtt.md#devices-that-host-their-own-broker)).

## On the dashboard

Machines appears under Monitor when the start config declares `machines`. Reading them takes the ops tier (superadmin, admin or engineer); changing machines takes an administrator.

**Machines** (`/machines`) lists every machine on every site in one flat table, needing attention first, with each machine's fleet as a column; search and tags narrow that list. Group bands it by site, or by fleet, where each band is a fleet on a line titled `site | line | fleet` and ordered by site, then line, then the fleet's stage; or by line, process, state, or any tag the fleets name in `facets`, such as cell. Each band shows its machine count. Each row shows the machine's state as its twin sees it, with its health beneath when something is off (offline, quiet, alarms, a hold, open escalations, out of service), and its first three tags; **+N more** opens the cell into every tag as a two-column list. Each row opens its fleet or its machine page. A row that needs attention reads warm with an alarm icon. Tags narrow the page in any combination: choose a key and value and press **Filter**, both suggested from every tag the machines carry, or click a tag in a row. A strip above counts machines by state and the machines that need attention, and each count is a filter. Search covers machine ids, addresses and every tag. **Add fleet** is here for administrators.

**A machine** (`/machines/:siteId/:fleetId/:machineId`) has five sections:

| Section | Shows |
|---|---|
| Now | **Current state**: the twin's state and time in state. **Transitions when** lists each condition out of the state as its own row, and a timed one counts down. **Recorded in state** lists what the state captures and its recent events, starting with the machine on entry. **Send a command** opens Command. A state blocked on an escalation names it and its role. Beside it, **Open escalations** a person resolves; the gateway's ready signals, jobs and commands fold under **Gateway activity** |
| Command | A form to send the machine a command by hand, with an example per command and the same request over HTTP. Shown to those who may send one |
| History | Every escalation that named the machine, newest first, with how each ended |
| Wire | The machine's own messages, in and out |
| Definition | Each field of its definition, its value and what it does, beside the definition as declared |

Its edit panel, for administrators, changes its line, description and attributes in place, sending only what changed, and the gateway keeps running. A new address or taking it out of service runs its fleet again.

**A fleet** (`/fleets/:siteId/:fleetId`) says what the fleet is (its site, stage, governors, the tags its machines carry, each a link to Machines filtered on it, and its definition's version), reads its definition (addressing, the roles its machines hand to, the commands they take), links to its machines on the Machines page, and shows every message its machines send and receive, live, on a capped tape. **Edit fleet** changes or retires its definition. **Provision a machine** opens the fleet's provisioning workflow on Invoke, when the fleet names one ([Provision a machine](#provision-a-machine)).

## Reference

### The wire record

Every message a gateway reads and every command it sends is published as one event, `machine.wire.<site>.<fleet>.<machineId|unknown>.<in|out>` (on NATS, `lt.events.machine.wire...`). Its `data`:

```typescript
interface WireEvent {
  type: 'machine.wire'; siteId: string; lineId: string; machineId: string | null; address: string | null;
  direction: 'in' | 'out'; channel: string; topic: string; id: string | null; at: string; retained: boolean;
  kind: 'presence' | 'snapshot' | 'job' | 'alarm' | 'telemetry' | 'report' | 'cmd' | 'reply' | 'receipt' | 'unknown';
  event: string | null;    // the job event, alarm state, command, reply status, presence or snapshot mode
  summary: string;         // one line
  violations: string[];    // what the protocol check found
  actions: { verb: 'claim' | 'accumulate' | 'resolve' | 'create-row' | 'refuse' | 'hold' | 'unmatched' | 'unreadable' | 'ack' | 'none'; rowId?: string; itemKey?: string; detail?: string }[];
  payload?: unknown;       // the raw payload; administrators only
}
```

`actions` is what the gateway did with the message: claimed, added to or resolved an escalation, parked one, refused it, held it for a person, found no escalation for it, or nothing, with the reason in `detail`. Telemetry joins the wire record only with `MACHINE_WIRE_TELEMETRY=on`. The gateway log is published the same way, as `machine.log.<site>.<fleet>.<event>`.

### Routes

| Route | Answer |
|---|---|
| `GET /api/machines/machines?q=&tags=&state=&attention=&sort=&limit=&offset=` | The machine index: one page of machines with their definition, tags, twin state, condition and job, and counts by state. `sort` is `fleet`, `site`, `line`, `process`, `state`, `attention`, or `tag:<name>` to order by any tag. `tags` is a JSON object of tag names to values (site, fleet, line, process or any attribute), all of which must match; `site`, `fleet`, `line` and `process` also work alone. `people` counts unmatched arrivals, protocol violations, registrations and every escalation a twin parks with `machineState` |
| `GET /api/machines/lines/:siteId/:fleetId/machines/:machineId/history?status=&type=&limit=&offset=` | Every escalation that named the machine, newest first |
| `POST /api/machines/lines/:siteId/:fleetId/machines/:machineId/commands` `{ op, args }` | Parks a `machine-command` escalation on the machine's role as the caller and answers `{ rowId }` |
| `GET /api/machines/lines/:siteId/:fleetId/machines/:machineId` | One machine as the registry holds it: `{ machine, tags, version }` |
| `PATCH /api/machines/lines/:siteId/:fleetId/machines/:machineId` `{ change, version? }` | Changes a machine's facts (administrators): `change` sets `line` (null clears it), `description`, and `attributes: { set, remove }`. Answers `{ machine, version, changed }`. Refused 400 for a bad change, 404 for no such machine, 409 when `version` is stale, 422 when a `unique` rule would break |
| `PUT /api/machines/lines/:siteId/:fleetId/machines/:machineId` `{ machine, version? }` | Adds or replaces a machine (administrators). Refused (409) when `version` is stale |
| `DELETE /api/machines/lines/:siteId/:fleetId/machines/:machineId` | Removes a machine (administrators). Refused (409) while it has an open escalation |
| `GET /api/machines/lines?q=&site=&machineLine=&attention=&sort=&limit=&offset=` | The fleet index: each fleet with its machines, health, `stage`, `governors` and `provision`, and each site with the production lines its machines name. `machineLine` keeps fleets with a machine on that line; `sort=site` orders by site, stage, fleet |
| `GET /api/machines/lines/:siteId/:fleetId` | The fleet as its leading replica sees it: each machine's presence, software, held units, open escalations and alarms |
| `GET /api/machines/machines/tags` | Every tag the machines carry, each with its values, and `facets`: the tags enabled fleets stamp on their escalations |
| `PUT /api/machines/lines/:siteId/:fleetId` `{ definition, version? }` | Writes the fleet's stored definition (administrators); the edit panel on Machines and on the fleet page |
| `DELETE /api/machines/lines/:siteId/:fleetId` | Removes the fleet from the registry, with its learned addresses (administrators). Its roles and its account stay |
| `GET /api/machines/lines/:siteId/:fleetId/wire?limit=&machine=&direction=&kind=&since=` | The fleet's last wire events from its leader, newest first (`MACHINE_WIRE_WINDOW`, 500 by default) |
| `POST /api/machines/lines/:siteId/:fleetId/inspect` `{ topic, payload, retained? }` | A dry run on the leader: what the codec reads and what the gateway would do. Nothing is applied |

The built-in `long-tail-machines` MCP server offers the same to agents: `list_machine_lines`, `get_machine_line`, `list_machines`, `get_machine`, `inspect_machine_message` and `send_machine_command`, and for administrators `update_machine`, `declare_machine_line` and `retire_machine_line`. It is served on `/mcp` when the start config declares fleets. See [MCP](mcp.md#machines-server).

Machine escalations carry the fleet as `fleetId`. Long Tail also writes it as `lineId`, the name older escalations use, so filters on either keep working. The production line is `line`.

### Topology and identity

```
 machines ──MQTT, TLS, client certificate──▶ broker ──────────bridge──▶ NATS JetStream
                                                  ▲                            ▲
                                                  └── gateway: commands         └── gateway: reads the streams
```

- **The broker** may be NATS itself: its MQTT listener serves the machines, and with `MACHINE_TRANSPORT=mqtt` the gateway reads them there, with no bridge. A site on several nodes clusters NATS ([MQTT](mqtt.md#a-broker-on-several-nodes)).
- **Machines** connect over MQTT 3.1.1 or 5, each with its own certificate; the common name (`{site}-{fleet}-{address}`) is its username. The broker's access list lets it publish only its own topics and read only its own commands.
- **Streams:** the bridge carries the fleet's topics one way into NATS JetStream, into `LINE_EVENTS` (30 days) and `LINE_TELEMETRY` (3 days), held in Long Tail's messaging server. The gateway reads events through a durable consumer, `<controller>-events`, and may not delete or purge a stream. Fleets on different protocols at one site share the two streams.
- **Commands** leave the gateway at QoS 1 on a persistent session, so they wait at the broker for a machine that is away.
- **The fleet's account:** one bot account per fleet, named `line-controller-{site}-{fleet}`, holds every machine role, the receiver roles and the operator role. Adding, moving or retiring a machine leaves the account as it is; a fleet of three hundred machines has one. `Machines.controllerName(siteId, fleetId)` returns its name, for a broker or workflow that assigns work to the fleet. The account has no password, and a fleet starts once that name is free of any person's account.
- **The escalation decides:** an escalation event only tells the gateway which escalation to read. It reads the stored escalation and acts on its role, status and metadata. An escalation acts only on a role the fleet's account holds.
- **Rendering:** for a site that bridges a Mosquitto broker into NATS, `Machines.renderSiteConf`, `renderMosquittoConf` and `renderMosquittoAcl(fleets, codecOf)` write the broker and NATS configuration for every fleet at a site, with each fleet's topics, bridge identity and access list taken from its own codec.

### Learned addresses

A fleet with `addressing: 'learned'` names its stations and lets each machine say which station it is, so a machine can be installed, moved or replaced without editing the fleet.

- Every message carries the machine's address (its topic level, tied to its certificate) and the station it claims. A station with no address yet is bound to the first address that claims it, and its waiting work goes out.
- A claim on a station bound to another address, or by an address bound to another station, parks a `machine-registration` escalation on the operator role. The claimant's messages have no effect until a person approves it.
- Each binding is kept on the fleet's record in the registry, written in one statement so an address holds one station at a time, and read back on taking the fleet.
- The broker's access list writes pattern rules on the username, so each certificate's common name must be its address.

### Configuration

These settings apply to every fleet and come from the environment:

| Variable | Default | Meaning |
|---|---|---|
| `MACHINE_TRANSPORT` | | `nats`: machine events come from the durable streams |
| `MACHINE_MQTT_URL`, `_PROTOCOL` | `_PROTOCOL` 5 | The broker, for commands and retained state; a comma-separated list fails over across a cluster's nodes. `4` for a broker that speaks only MQTT 3.1.1, such as NATS |
| `MACHINE_MQTT_CA`, `_CERT`, `_KEY` | | TLS files. `{clientId}` in a path picks each identity's certificate |
| `MACHINE_TOPIC_ROOT` | `line/v1` | The topic root the codecs share |
| `MACHINE_REPLY_TIMEOUT_MS` | `5000` | Wait for a command reply |
| `MACHINE_DISPATCH_ATTEMPTS` | `3` | Tries per command before `no-reply` |
| `MACHINE_DISPATCH_TTL_MS` | `600000` | How long a sent job stays valid at the machine |
| `MACHINE_OFFLINE_DEBOUNCE_MS` | `15000` | Offline this long before a `machine-offline` escalation |
| `MACHINE_QUIET_MS` | `90000` | Silent this long before a `machine-quiet` escalation; `0` turns it off |
| `MACHINE_RECEIPT_DELAY_MS` | `250` | How long confirmed message ids gather before a receipt goes out |
| `MACHINE_PROGRESS_STEP` | `25` | How far progress moves between kept items when a watch sets no `step` |
| `MACHINE_WIRE_TELEMETRY` | `off` | `on` adds telemetry to the wire record |
| `MACHINE_WIRE_WINDOW` | `500` | How many wire events a fleet's leader keeps for `GET .../wire` |
| `MACHINE_HANDLER_TIMEOUT_MS` | `5000` | How long a request or notice handler runs before its message parks |

### Testing a codec

A codec is proven against the real gateway in memory. The package provides in-memory transports (`Machines.MemoryBroker`, `MemoryMachineBus`, `MemoryEscalationFeed`), and `@hotmeshio/long-tail/build/services/machines/testing` provides an in-memory Long Tail (`FakeLongTail`) and `until`. The test plays the machine: it answers the commands the gateway sends and publishes the messages a machine would, such as ones captured from a real machine.

```typescript
import { Machines } from '@hotmeshio/long-tail';
import { FakeLongTail, until } from '@hotmeshio/long-tail/build/services/machines/testing';

const fleet = Machines.loadFleet('./fleet.json');
const codec = myCodec(fleet);

// 1. Broker, escalation feed, Long Tail and the gateway, all in memory
const broker = new Machines.MemoryBroker({ redeliverMs: 5 });
const feed = new Machines.MemoryEscalationFeed(broker);
const lt = new FakeLongTail(feed);
const gateway = new Machines.MachineGateway({
  bus: new Machines.MemoryMachineBus(broker, Machines.lineFilter(codec.root, fleet.siteId, fleet.fleetId)),
  feed, lt, line: Machines.fleetLine(fleet), codec,
  settings: { topicRoot: codec.root, replyTimeoutMs: 50, dispatchAttempts: 2, offlineDebounceMs: 10, dispatchTtlMs: 60_000, quietMs: 0 },
});
await gateway.start();

// 2. Play the machine: answer what the gateway sends
broker.connect('p1s-01');
broker.subscribe('p1s-01', myCommandTopic('p1s-01'), (msg) => broker.publish(myReplyTopic, myAcceptedReply(msg)));

// 3. Park a watch the way a workflow would, publish the machine's message, read the outcome
const watch = lt.parkRow(Machines.machineWatch(Machines.commandTarget(fleet, 'p1s-01'), { until: { on: 'finished' } }));
broker.publish(capturedFinish.topic, capturedFinish.payload);
expect((await lt.ended(watch.id)).resolver_payload).toMatchObject({ matched: 'on:finished' });
```

The same rig covers the hard cases: cut the machine off for `no-reply`, answer with a refusal, or stop and start the gateway to prove a new leader reads its escalations back.
