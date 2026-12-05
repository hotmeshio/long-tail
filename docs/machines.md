# Machines as resolvers

A workflow step parks an escalation row and waits. A person resolves it on the dashboard, an API caller resolves it over HTTP, and with the machine surface a machine resolves it over MQTT. The row, the wait and the result are the same in every case. By the time the row resolves, the protocol has been turned into data on the escalation, the same way a form submission is.

This page is the contract for a host. A runnable factory lives in [examples/workflows/machine-line](../examples/workflows/machine-line/README.md).

## Fleets and the gateway

A fleet is the machines one gateway hears, all speaking one codec: the printers on a shop floor, the presses and inspection stations of a finishing line. Long Tail runs one gateway per fleet. The gateway is the ear: the single listener for its machines, reading every message they send through the fleet's codec and writing every command they receive. Workflows never listen to a machine directly; they park rows, and the gateway serves them.

```typescript
import { start, Machines } from '@hotmeshio/long-tail';

await start({
  // ...database, workers, roles
  machines: {
    fleets: [
      { ...Machines.loadFleet('/etc/printers.json'), codec: printerCodec },   // the printers, and what they speak
      Machines.loadFleet('/etc/finishing.json'),                               // the generic line protocol
    ],
    rows: myRows,       // optional: how your rows read as handoffs (default: the standard handoff facets)
  },
});
```

A fleet without a `codec` speaks `machines.codec`, or the generic line protocol when that is unset too. Transports come from the environment (see [Configuration](#configuration)). `mqtt` is an optional peer dependency; install it in the host when a fleet runs. Declaring `machines` opens the dashboard's [Machines and Fleets](#machines-and-fleets-on-the-dashboard) views.

For each fleet, one replica leads (a Postgres advisory lock held on its own connection), makes sure the fleet's bot accounts exist, and runs the gateway. Other replicas wait on the lock and take over when the leader's session ends; the new leader reads the fleet's open rows back, so it carries on where its predecessor stopped. A replica whose connection drops or is refused, as while Postgres restarts, contends again every 5 seconds.

What the gateway does with what it hears is the workflow's to say, row by row: [assign](#rows) a job with a handoff, [ask](#commands) for a command, [watch](#watches) for what matters.

### The fleet registry

Fleets are declared two ways, and both land in one registry (`lt_machine_lines`) that every replica reads: in code, through `start({ machines })`, and through the API, `PUT /api/machines/lines/:siteId/:fleetId`. A fleet declared through the API speaks `machines.codec`.

The registry keeps each fleet's definition, who declared it (`source`: `code` or `api`), and a `version` that advances once per change. Ownership follows `configSource`, as roles do:

- `db` (the default): a code fleet is inserted when absent and left as it is afterwards; a declaration that differs from the row is logged as drift and the row stands.
- `code`: a code fleet is written whenever its declaration differs, advancing the version once; the row then matches the code again.
- A fleet's own `reset` decides for that fleet: `true`, code owns it; `false`, code seeds it once and the registry owns it, so machines join and change at runtime through the API even under `configSource: 'code'`.

Boot applies the code fleets under these rules, logs one report (applied, unchanged, db-owned, and code fleets the registry still holds that code no longer declares), then runs every enabled fleet the registry holds, code and API alike. Boot never deletes a fleet: a fleet leaves the registry only through `DELETE /api/machines/lines/:siteId/:fleetId`. An API declaration applies the fleet's station, exit and operator roles where none exist (the host's own role declarations win), runs the fleet on the replica that took the request, and publishes `machine.line.<site>.<fleet>.declared`; every other replica reads the row back and runs it too. Retiring a fleet publishes `machine.line.<site>.<fleet>.retired` and each replica stops it; the fleet's roles and bot accounts stay.

The registry is Long Tail's side of a fleet. The site's side, its broker's certificates and ACL and its NATS permissions, is rendered from the fleets it serves (see [Topology and identity](#topology-and-identity)); a fleet declared through the API leads only once the site knows it too. Until then the replica stands by and logs `machine_gateway.line.leadership_lost` with the broker's refusal, and the registry row waits.

## The fleet file

```json
{
  "siteId": "site-1",
  "fleetId": "line-1",
  "roles": { "exit": "inspector", "operator": "line-operator", "receivers": ["harvester"] },
  "machines": [
    { "machineId": "bond-cell-1", "process": "bond", "role": "bond-cell", "carrier": "none",
      "cycleSec": 8, "queueDepth": 4, "recipes": { "RCP-BOND-A": ["2"] }, "allowedSoftware": ["1.4.0"] }
  ]
}
```

`siteId` and `fleetId` are topic levels, and a handoff names its fleet with the same two facets.

| Field | Meaning |
|---|---|
| `machines[].role` | The role whose handoff rows the machine resolves. Default `line-<process>` |
| `machines[].address` | The physical machine on the wire: its topic level, client id and certificate name, such as a permanent UUID that stays with the machine if it moves. Default `machineId`, which stays the station that rows, roles and routes name |
| `addressing` | `declared` (default): each address is `machines[].address`, or the station's id. `learned`: a station with no `address` learns it from the machine that claims it. See [Learned addresses](#learned-addresses) |
| `roles.exit` | The role of the person who receives units at the end of a route. Default `line-exit` |
| `roles.operator` | The role that gets failed handoffs, stopping alarms, and offline or quiet machines. Default `line-operator`. A workflow that parks its own failure decisions reads it too: `machineUnitRoute` takes it as `operatorRole` |
| `roles.quality` | The role that decides units a machine finished on hold: release, rework or scrap. Default `line-quality` |
| `roles.receivers` | Other roles of people who take units straight from a machine. Machine bots join these roles and the exit role, so they can record their releases on those rows |
| `machines[].allowedSoftware` | Versions the fleet accepts. A machine reporting another version is refused before any dispatch |
| `machines[].queueDepth` | Most jobs the machine is sent or holds at once. Unset: no limit. See [Pacing](#pacing) |
| `machines[].paceBy` | `ready`: the machine takes a job only after it says it is ready for one, and is sent its job on creation in any fleet. See [Pacing](#pacing) |
| `machines[].requireArtifact` | The machine needs a job file. A handoff with neither the job's `artifactUrl` and `artifactSha256` nor an `artifact` on every unit is refused before anything is sent |

`start({ machines })` declares the station, exit and operator roles unless `roles` already declares them; set `declareRoles: false` to own them all.

| Field | Meaning |
|---|---|
| `machines[].enabled` | `false` takes the machine out of service: its gateway neither hears it nor sends it work, and escalations parked for it wait on its role. It keeps its station, role and bot account |
| `machines[].attributes` | Anything you record about the machine (model, nozzle, material, bay), as names mapped to strings, numbers or booleans. Shown on the dashboard, searchable in the machine index |

### Machines join a running fleet

A machine is added, changed, taken out of service or removed one at a time, while everything runs:

| Request | Does |
|---|---|
| `PUT /api/machines/lines/:siteId/:fleetId/machines/:machineId` `{ machine, version? }` | Adds the machine, or replaces the one with that id (administrators). One versioned write of the fleet's definition |
| `DELETE /api/machines/lines/:siteId/:fleetId/machines/:machineId` | Removes the machine (administrators). Refused (409) while it holds an open escalation, and for the fleet's last machine |

Each change applies the fleet's station roles where none exist, runs the fleet again on every replica on its new definition (a takeover: the leader reads every open escalation back), and publishes `machine.line.<site>.<fleet>.declared`. The server keeps running. `version` refuses the write when someone changed the fleet first. A fleet that code declares under `configSource: 'code'` refuses a machine-level change (409), since the next deploy would overwrite it; change it in code.

A codec that maps addresses to stations (the Bambu codec, the generic codec with declared addresses) builds that map when it is made, so a fleet that changes at runtime declares its codec as a function of the fleet. The surface calls it again with each new definition:

```typescript
machines: { fleets: [{ ...printers, codec: (fleet) => bambuCodec({ root, fleet }) }] }
```

`machines.codec` may be a function of the fleet too, for fleets declared through the API.

## Rows

A machine handoff is a row on the receiving machine's role (a handoff to a person goes on one of the fleet's receiver roles) whose metadata says what to move:

| Facet | Meaning |
|---|---|
| `siteId`, `fleetId` | The site and fleet; a gateway acts only on its own fleet's rows |
| `units` | `[{ unitId, carrierId, artifact?, artifacts?, parameters?, refs? }]`: the units that move together; any of a route's units, all or some. A unit's `artifact` is its own file, such as a per-unit model, and `artifacts` its files when it has several; each is `{ url, sha256, id?, contentType?, sizeBytes? }`. Its `parameters` are its own settings and its `refs` its own references |
| `jobId`, `senderJobId` | The receiver's job and the sender's. Each open handoff into a machine names its own job; a second open row naming the same job there resolves `dispatch-refused`. A row for some of a sender job's units still receives their releases, however the codec split that job |
| `fromMachine`, `toMachine` | Machine ids, or null for line entry and for a person |
| `recipeId`, `recipeVersion`, `process` | What the receiver runs |
| `artifactUrl`, `artifactSha256` | The job file, by reference |
| `parameters` | Settings for the job, sent to the machine as given. Long Tail does not read them; what they mean is between the host and its codec |
| `refs` | The host's references for the job by name, `{ orderId: 'ORD-9', batch: 'B-2' }`: string values only, others are dropped. Sent with the dispatch as `refs` (and each unit's as `units[].refs`) and containment-searchable on the row: `GET /escalations?facets={"refs":{"orderId":"ORD-9"}}` |
| `attempt` | Retry number |
| `exit` | `finish`, on a hop with no receiving machine: the sender's finish ends the row (see below) |

The gateway dispatches to `toMachine` when the row is created, or, under a codec that dispatches on arrival, once every unit has arrived there. It claims the row as that machine once the machine accepts. It records each unit's release by the sender and each arrival at the receiver as items. It resolves the row as the receiver once every unit has arrived:

```typescript
{ received: true, receiver: 'cut-01', units: ['U1', 'U2'] }
```

When a handoff ends without every unit (a failure, a timeout, a cancel), the gateway withdraws only the jobs it sent whose units never reached the receiver, so nothing queued for an absent unit runs later; a job that never went out, because the row was waiting for room or for its units to arrive, leaves the receiver nothing to withdraw. A job some of whose units already arrived is under way: it stays, and what happens to it is the workflow's next decision. A workflow that wants it stopped parks a `cancel` command row (see Commands).

`Machines.handoffProgress(units, items)` reads where a handoff's units stand from its items (a row's items, or `$accumulated` on a finished wait): `{ released, arrived, missing }`. A workflow reads it to decide what a split means for its own process.

On arrival dispatch, the units are already at the receiver, so the row resolves `received` once the machine has the job: at its acceptance, or, when the acceptance says `preparing: true`, at the `completed` reply that follows, however soon after the acceptance it comes; a `failed` reply meanwhile ends the row `dispatch-failed`. A gateway taking the fleet over resolves such a row at once if the machine's snapshot holds the job, since the reply it waited for may have passed. A new row for units the machine already holds from an earlier attempt (a job it failed to prepare, then the operator's retry) is dispatched at once with the arrivals the gateway kept, so the units are not scanned in twice. The job then runs with its row ended; the gateway remembers the row for as long as the machine holds the job's units, so a machine that restarts with the job unfinished is sent it again from that row (the same command id and issue time while the validity round lasts, flagged as a retry), with no verb on the row. A gateway taking the fleet reads the fleet's 500 most recently resolved handoff rows back, so it remembers the jobs an earlier gateway sent the same way. A restart that loses a job no row covers logs `machine_gateway.dispatch.unrecoverable` with the jobs, and the next hop's row times out as its route decides.

A hop with no receiving machine (`toMachine` null) and `exit: 'finish'` ends when the sender is done with its units: once every unit's release is on the row, from an ok `finished` or a pass-through release, the row resolves `{ received: true, units }` as the sender; a not-ok finish resolves it `sender-rejected`. Without `exit`, such a row waits for a person on its role.

When the handoff ends without a receipt, the row resolves `{ received: false, errorCode, unitId?, result?, reason?, detail, code? }`. `detail` is text for a person; `code` is the machine's structured code when its reply carried one, so a workflow can branch on it:

| `errorCode` | Cause |
|---|---|
| `dispatch-refused` | The machine refused or failed the dispatch (mode, recipe, queue, artifact), or the machine requires an artifact and the row has none. The reason is in `detail`, and `code` is the reply's code when it had one |
| `dispatch-failed` | The machine accepted the job, then could not prepare it (artifact, recipe). The reason is in `detail`, and `code` is the reply's code when it had one |
| `no-reply` | No reply after every attempt with the same command id, and the machine's snapshot does not list the job, or it sent none (`detail` then says the state is unknown). A job the snapshot lists counts as accepted. The dispatch is cancelled, so a copy still queued for an absent machine never runs |
| `software-unsupported` | The machine runs a version the fleet does not allow |
| `sender-rejected` | The sender finished a unit as reject, hold, scrap or rework; `result` says which. Its reason is in `reason` and `detail` |
| `jam`, `incomplete-handshake`, `carrier-mismatch`, `unreadable-id` | The move between machines failed |
| `withdrawn` | The receiver gave the job back |

A row on a person's role resolves the same way, from the dashboard. A workflow can mix both in one route and never tell them apart.

### Traceability

When a sender finishes a unit, the gateway records the release on the row and, in the same statement, merges two facets into the row's metadata:

| Facet | Holds |
|---|---|
| `trace` | One entry per unit: `{ unitId, machineId, jobId, result, materials: [{ material, lot }] }` |
| `lots` | Every lot those units consumed, once each |

Both are containment-searchable, so the rows that used a lot, and with them the units, are one query: `GET /escalations?facets={"lots":["LOT-7"]}`. A unit's whole path is every handoff row whose `units` holds it. A unit a machine passes through without processing is released with `processed: false` and no finish before it; the release itself is then written to the next hop as its `released:<unit>` item, so the hop records the pass-through. The sender's full finished record stays on the row as its `released:<unit>` item. When that record is not ok, the row is first claimed for the machine that resolves it, so the record and the `sender-rejected` resolution land on a row no receiver can end in between. A codec maps its own lot fields into `materials`.

### Job lifecycle on the row

With `MACHINE_LIFECYCLE=on`, while a machine works a job, the gateway notes the job's milestones as items on the open row that holds it, as the machine's bot:
- the dispatch into the machine, until its units arrive;
- after that, the handoff out of the machine.

| Item | When |
|---|---|
| `started:<unit>` | The machine reports `started` |
| `progress:<unit>:<step>` | `progress` crosses a step of `MACHINE_PROGRESS_STEP` percent (25 by default, so 25, 50 and 75); the row's `progress` facet holds the latest `{ percent, remainingSec, stage, detail, at }` |
| `stage:<unit>:<stage>` | `progress` names a `stage` the job has not reached before, for machines that report named steps rather than a percent |
| `paused:<alarm>:<raisedAt>` | A stopping alarm is raised at the machine (the alarm row still goes to the operator role) |
| `resumed:<alarm>:<raisedAt>` | The machine clears that alarm |

A handoff can name its own items instead, with `metadata.watch` (see [A handoff's own items](#a-handoffs-own-items)).

Every other progress message stays in the stream, so an hour-long job leaves a handful of items on its row. A row parked with a limit on its items (`accumulate: { max }`) gets no notes, so they never take a slot its units need. Off, the rows hold only their releases and arrivals. A machine whose job runs before its units arrive, such as a printer whose part exists only once the print finishes, reports the arrival at the end, and the whole job lands on the one row. A `progress` job event may carry `percent` (0 to 100), `remainingSec`, a `stage` name and a `detail` object.

### Decisions on a failed handoff

`Machines.handoffDecisions(errorCode)` gives a default set of decisions for a failed handoff. A failure in the move leaves the units on the line, so `retry`, `manual` and `scrap` all fit. Units the sender finished as not ok (`sender-rejected`) leave the line and never re-enter it, so only `manual` and `scrap` fit; units finished on hold (`result: hold`) are the exception, and the example route asks the quality role instead (`Machines.HOLD_DECISIONS`: `release`, `rework`, `scrap`), sending the decision to the holding machine as the command the codec declares for it (`dispositionOp`) when it declares one. After a `partial-arrival` (a timeout once only some units arrived) the units are split between two stations, and a retry of the same hop would ask the sender for units it no longer holds, so the default offers `manual` and `scrap`. A workflow is free to offer its own decisions instead, such as moving only the missing units on; the platform reports the facts and does not choose.

The example route's policy for a split: it stops the receiver's job with a `cancel` command row, then a person collects each group of units where it stopped.

A host whose rows already carry their own facets supplies a `HandoffRowAdapter`:

```typescript
const rows: Machines.HandoffRowAdapter = {
  openRows: () => [{ type: 'station-step' }],          // read when a replica takes the fleet
  toHandoff: (row) => row.type === 'station-step' ? { siteId: row.metadata.plant, /* ... */ } : null,
};
```

## Pacing

A machine with a `queueDepth` is sent no more jobs than that at once. A handoff beyond it waits in the machine's role queue, pending and unclaimed, the way work waits for a busy person. The oldest waiting row goes out when the machine has room, and a full machine holds back its later rows even when a smaller one would fit. A machine with nothing in hand always takes the next row, even one with more jobs than the depth.

A machine's load is every job it has been sent or still holds:
- rows dispatched into it;
- rows whose units still wait on it to move on;
- units that arrived and have not left.

A unit leaves when the machine releases it, when it arrives at the next machine, or when the machine's snapshot no longer lists its job. A replica taking the fleet reads every open row back before it sends anything, so pacing survives a restart; a handoff row that was never given items, one parked by hand on a machine's role, reads as holding none.

A machine declared `paceBy: 'ready'` is sent one job per ready it says: a `ready` message, or a snapshot with `ready: true`. Each ready is a `machine-ready` row on the machine's role, created once per message (keyed `machine-ready:{site}:{fleet}:{machine}:{message id}`), so a replayed message raises nothing new. A ready said while nothing waits is kept for the next row, and its queue depth still applies. The next dispatch spends the ready: once the machine accepts the job, the row resolves `{ decision: 'dispatched', rowId }`, naming the handoff, and a dispatch the machine refuses or never answers gives the ready back. `ready: false` resolves the machine's unspent readies `{ decision: 'withdrawn' }`. While a spent ready waits for the machine's acceptance, a further ready from it raises nothing.

A new leader reads open ready rows back before it sends anything, so a ready said before a takeover still admits one job, with no new ready from the machine. When the last ready a machine spent names a handoff that is still open and unclaimed, the new leader gives that ready back and sends the handoff again under the same job. A person or workflow may mark a machine ready by hand: `Machines.readyRow(Machines.commandTarget(fleet, 'printer-1'), 'plate swapped')` builds the row, with `siteId`, `lineId`, `machineId` and `reason` as metadata.

A machine paced by ready asks for its job, so it is sent the job on creation in any fleet; in a fleet whose codec dispatches on arrival, the other machines still wait for their units to arrive. Its handoff ends the way one on a creation line does: on the receiver's `arrived` job event, which a codec may infer from another event (see [The wire](#the-wire)).

A `machine-hold` row keeps its machine from every dispatch while it is open, whatever its depth, as for a plate swap; rows for the machine wait in its queue, and the oldest goes once the hold resolves, is cancelled or expires. `Machines.holdRow(Machines.commandTarget(fleet, 'printer-1'), 'fresh plate')` builds one on the machine's role, with `siteId`, `lineId`, `machineId` and `reason` as metadata. A hold carries no job, so lifecycle notes never land on it. A new leader reads open holds back before it sends anything. A hold takes effect once the gateway sees the row's create event, a few milliseconds after the row is written; a dispatch sent before then stands, so a person or workflow that needs the machine idle waits for its current job to end.

## Commands

A host asks a machine to start, stop, pause, resume, change over, cancel a job (`cancel` needs `args.jobId`), report a `snapshot`, or do anything its codec declares (`rowOps`, see [The wire](#the-wire)) by parking a `machine-command` row on the machine's role, from a workflow step or through the API, the way it asks a person for anything. `stop` with `args.jobId` stops that job at a safe point and holds its units; without it, the machine finishes the current unit and takes no more:

```typescript
const reply = await conditional<Machines.CommandResolution>(`changeover-${orderId}`, {
  ...Machines.commandRow(Machines.commandTarget(fleet, 'bond-cell-1'), 'changeover', { recipe: { id: 'RCP-BOND-B', version: '1' } }),
  timeout: '10m',
});
```

Asking a machine for a command takes the same access as parking any row on its role: write access to that role, or a workflow that parks the row. A command row on any other role resolves `unsupported`.

The gateway sends the command and resolves the row with the reply, as the machine that gave it:

```typescript
{ accepted: true, machineId: 'bond-cell-1', op: 'changeover', status: 'accepted', reason: 'changing over to RCP-BOND-B v1' }
```

| `status` | Meaning |
|---|---|
| `accepted` | The machine took the command |
| `completed` | The machine carried out a command it first accepted as `preparing` (see below) |
| `refused`, `failed` | The machine said no; its reason is in `reason` (a changeover to a version it does not hold is refused), and `code` is the reply's structured code when it carried one |
| `no-reply` | No reply after every attempt. The command expired at the end of the asking, so a copy that reaches the machine later is refused, never run |
| `unsupported` | Not a command a row may ask for (a control op the codec declares, `snapshot`, or one of its row ops), args that fail the op's declared schema, not a machine in this fleet, or a command the fleet's codec has no message for; nothing was sent |
| `sent` | A one-way command (`rowOps` entry `{ op, reply: false }`): published once, with nothing to wait for |

`accepted` is true for `accepted` and `completed`. A reply's `data`, such as a value the machine read, is on the resolution as `data`.

A reply with `preparing: true` holds the row: the machine took the command and will say more under the same `cmdId`. The row resolves with that later reply (`completed`, `failed`, `refused`), keeping the held reply's `data` unless the later one brings its own. When none comes within the op's `settleMs` (or, without one, the command's own window), the row resolves with the held reply, so a change the machine accepted and had no need to make still ends `accepted`. A gateway taking the fleet while the row is open sends the command again under the same `cmdId`.

A `snapshot` row resolves with the reply like any command, and the machine's snapshot follows on its own channel; a dashboard or a workflow asks for a machine's state this way.

A command's `args.expiresAt` is the end of the gateway's own wait for the reply. A protocol with no expiry on the wire leaves it unread; nothing else depends on it.

A command is sent again, under the same `cmdId` and with the same arguments, by a gateway that takes over the fleet while its row is open. Its `expiresAt` counts in rounds of the asking from the row's creation, and a round begins only once the one before it has expired; a command sent in a later round goes out as a new one, `<row>:command:r<n>`, never as an old one with changed arguments. Dispatches work the same way with `MACHINE_DISPATCH_TTL_MS`, counted from the row's creation, or for `dispatchOn: 'arrival'` from the last unit's arrival, so a machine never holds two valid commands for one row.

The example's `machineCommand` workflow is this one step.

A codec declares a command the machines never reply to as `{ op, reply: false }` in `rowOps`. Its row is sent once and resolves `sent` by the controller at once; it is never sent again and never expires.

## Watches

A workflow listens to a machine by parking a `machine-watch` row on the machine's role and sleeping. The gateway hears every message the machine sends, so it does the listening: it adds the events the watch takes as items, keeps the watch's aggregates current, and resolves the row when the watch's `until` holds. The workflow wakes once, with the result.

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
// seen.matched: 'on:finished'; seen.aggregate: { percent: 100, stops: 0, peakBedC: 61 }; seen.$accumulated: the items
```

The fleet and its codec decide what the gateway hears. The watch decides what this workflow wants of it.

| Part | Says |
|---|---|
| `take` | Which events become items, by kind: each job event (`started`, `progress`, `finished`, `withdrawn`, `arrived`, ...), `stage` (a progress that names a stage), `alarm`, `presence`. `key` is a template over the event's fields (`{step}` is the progress step reached); a key is added once, so it decides what counts as new. `keep` lists the fields the item holds (all of them when left out). `when` takes only matching events. `step` sets the progress step, the deployment's `MACHINE_PROGRESS_STEP` by default |
| `aggregate` | Running values. `from` is a kind, or a kind and a field (`progress.percent`); `reduce` is `latest`, `first`, `max`, `min`, `count`, `sum`, or a reducer the deployment registered; `when` reads only matching events |
| `until` | What resolves the watch, any or all of: `on` an event after the watch opened (with an optional `when`); `is` a state true now (`alarm: 'raised' \| 'none'`, `presence: 'online' \| 'offline'`, `ready`, `lastEvent`); an aggregate compared (`{ aggregate: 'stops', gte: 1 }`); `after` a duration (`30s`, `15m`, `6h`) |
| `max` | Resolve once this many items are taken (the seed not counted) |
| `jobId` | Read only this job's events; alarms and presence still count |

Every event carries its message's fields plus `kind`, `at` and `machineId`; alarms and presence carry `state` (`raised` or `cleared`, `online` or `offline`).

How a watch runs:

- **It opens with a seed.** The gateway claims the row as the machine and adds a `seed` item: the machine as the gateway knows it (`online`, open `alarms`, `ready`, `lastEvent`, `lastJob`). Aggregates that read a state (`latest`, `first`, `max`, `min`) start from the last job event; counts and sums start empty. An `is` condition that already holds resolves the watch at once.
- **It stays claimed.** A watch may stay open longer than the gateway's claim on it, as an idle printer's watch does for a day. When an add or the resolve finds the claim lapsed, the gateway claims the watch again and repeats the verb once.
- **`on` is news, `is` is state.** `on` holds only for an event heard after the watch opened, so a watch parked right after a dispatch never matches the previous job's `finished`. `is` holds whenever the state is true, including the moment the watch opens.
- **Aggregates ride on items.** They are written to the row's `metadata.aggregate` in the same statement as each item, and returned in the resolution. Between items they live in the gateway; the stream keeps every message.
- **It resolves as the machine** with `{ machineId, matched, aggregate }`. `matched` names what held: `on:finished`, `is:alarm=raised`, `aggregate:stops>=1`, `after:6h`, or `max`.
- **A watch the fleet cannot serve resolves at once,** unclaimed, with `{ matched: 'refused', refused: true, reason }`: a kind or field its machines' events do not carry, a reducer nobody registered, a machine not in the fleet, or a role other than the machine's. `machineWatch()` throws on a malformed spec before the row is parked.
- **A takeover keeps it.** The next leader reads open watch rows back with their items and `metadata.aggregate`, so `max` keeps counting and nothing is seeded twice; `after` counts from the row's creation. A `latest`, `max` or `min` recovers from the next event; a `count` or `sum` is exact when its events are also items, and otherwise counts what the new leader hears.
- **A person ends a watch by cancelling it**, and the workflow's wait returns `null`. A watch stays open until its `until`, its `max`, the workflow's `timeout`, or a cancel.

Any number of watches may read one machine; each keeps its own items and aggregates. The example's `watchMachine` workflow is this one step.

A workflow that parks one watch after another, one per state its machine is in, is the machine's twin. Set the watch's `subtype` to the state, and the machine index shows it; a twin waiting on a person instead (a printer out for service) sets `machineState` on the escalation it parks, with the machine's `siteId`, `fleetId` and `machineId`. Someone else may end a twin's watch with news only they have: a gantry's workflow that has unloaded a printer resolves the printer twin's `unloading` watch with `{ unloaded: true, plateId }`, and the twin reads the payload (with `matched` unset) to choose its next state.

### Fields and reducers

A codec's events carry the line protocol's fields. A codec that reports more declares them in `vocabulary`, by kind, as dot paths:

```typescript
const codec: LineCodec = { /* ... */ vocabulary: { progress: ['detail.layer', 'detail.layers', 'detail.bedC', 'detail.nozzleC'] } };
```

Once a kind names any path under a field such as `detail`, a watch may name only those paths under it, so a misspelled field is refused rather than read as empty.

A reducer the built-ins do not cover is code the deployment registers, and a watch names it:

```typescript
start({ machines: { fleets, reducers: { nozzleDrift: (prev, value, event) => Math.max(Number(prev ?? 0), Math.abs(Number(value) - event.detail.nozzleTargetC)) } } });
// aggregate: { drift: { from: 'progress.detail.nozzleC', reduce: 'nozzleDrift' } }
```

### A handoff's own items

A handoff into a machine can carry `metadata.watch` with `take` and `aggregate`. The gateway then reads the machine's events for that job through the same engine and writes those items to the handoff as the machine, in place of the lifecycle notes, whether or not `MACHINE_LIFECYCLE` is on. `Machines.lifecycleTake(step)` is the default notes as a `take`, to start from:

```typescript
metadata: { ...facets, watch: { take: { ...Machines.lifecycleTake(10), alarm: { key: 'alarm:{alarmId}:{state}' } }, aggregate: { peakBedC: { from: 'progress.detail.bedC', reduce: 'max' } } } }
```

The handoff still ends on its arrivals, so its watch has no `until` or `max`, and it cannot take `arrived` or `released` or use their keys. A watch the fleet cannot serve adds one `watch-refused` item with the reason, and the handoff carries on without notes. Aggregates go to `metadata.aggregate`; the lifecycle `progress` facet is written only by the default notes.

## Requests

A machine may ask the host something: a material it was handed, a part it cannot place, a value only the host knows. Its codec marks the decoded message `answer: { op, ref?, role?, withinMs?, workflow? }`, and the gateway parks one `machine-request` row for it, on `role` (the machine's own role by default). The row is created once per message, keyed by the machine and `ref` (the id the answer names: the codec's, else the message's receipt id, else its envelope id), so a redelivered or replayed message parks nothing new. The message is confirmed only once its row exists.

The row's metadata holds `siteId`, `lineId`, `machineId`, `op`, `ref`, `withinMs` and `event`, the message as the codec decoded it. Whoever decides adds the answer as the row's `answer` item: a workflow or an activity through the accumulate API, a scan step that accumulates into the row, an agent through `accumulate_item`, or a person in the row's items panel:

```typescript
const { itemKey, payload } = Machines.answerItem({ accepted: true, lot: 'LOT-7', quantity: 4 });
await lt.escalations.accumulate({ id: requestRowId, itemKey, payload });
```

The gateway sends the answer once, through `encode`, as the request's `op` (or the `op` the answer names, one a command row may ask for), with `respondingTo: ref` on the command, and resolves the row as the controller:

```typescript
{ answered: true, machineId: 'loader-1', op: 'material-ack', ref: 'm-81f3', status: 'sent', answeredBy: '<user id>' }
```

It waits for no reply. An answer the codec has no message for resolves `unsupported`. A request that someone resolves or cancels directly ends with no answer sent.

A request with `withinMs` still unanswered after that long raises one `machine-request-overdue` row on the fleet's operator role, naming the request. An answer added later is still sent, and the overdue row then resolves `answered`.

A gateway taking the fleet reads back the open requests and their overdue rows. A request that already holds its answer is answered at once; the others are watched again from their creation. A gateway that stops between sending an answer and resolving its row leaves the row open, and the next one sends the answer again with the same `respondingTo`, so the machine drops the duplicate.

An answer is checked when it is added, on any replica that runs the row's fleet: the codec encodes it as a dry run, with the row's machine, `op` and `respondingTo: ref`. An op the fleet's codec cannot send, args that are not an object, or an `encode` that returns no messages or throws refuses the add with 422 and the reason, and the row stays open for a correct answer. `encode` must therefore be free of side effects.

### Notices

A message the host must record but not answer (material taken off a machine, a count) is marked `notice: { ref?, role?, kind?, withinMs?, workflow? }`. The gateway parks one `machine-notice` row for it, keyed like a request (`machine-notice:{site}:{fleet}:{machine}:{ref}`), with `kind` as its subtype and the same metadata less `op`, and confirms the message only once the row exists. Nothing is sent to the machine: whoever records the notice resolves the row. With `withinMs`, a notice still open after that long raises one `machine-request-overdue` row on the operator role, which resolves `recorded` once the notice ends. A message marked both ways is a request.

### Starting a workflow

`workflow: { type }` on an `answer` or a `notice` starts that workflow once the row exists, while it is open, before the message is confirmed. Its id is `{rowType}-{rowId}` (`machine-request-<id>`), so a redelivery, a second gateway or a crash before the confirm starts nothing twice. Its data is:

```typescript
{ rowId, type, siteId, lineId, machineId, op?, ref, event }   // op on a request only
```

The workflow answers a request the way anyone does, by adding the `answer` item, and records a notice by resolving its row. If it fails, the row stays open and its overdue row still reaches a person. The workflow needs an invocable config or a registered worker; one that cannot start (an unknown type, one not invocable) is logged as `machine_gateway.row_workflow.failed` and the message is confirmed. A gateway taking the fleet starts no workflows: every confirmed message already had its start.

## The wire

The gateway works in the generic line protocol. A codec translates:

```typescript
interface LineCodec {
  root: string;
  channels: { events: string[]; telemetry: string[]; commands: string[] };   // MQTT filters under each machine
  topicFor?(scope: { siteId?, lineId?, address? }, channel: string): string; // the topic layout; absent levels are +
  unitsPerDispatch: number | null;                        // 1: one dispatch per unit
  dispatchOn?: 'created' | 'arrival';                     // when a handoff's job goes out
  strict?: boolean;                                       // broken messages go to a person, never acted on
  snapshotOnStart?: boolean;                              // ask every machine for a snapshot on taking the fleet
  retainedAlarms?: boolean;                               // active alarms stay retained on the broker until they clear
  alarmIds?: 'recurring' | 'occurrence';                  // what an alarm id names; recurring by default
  controlOps?: readonly Op[];                             // the control ops the machines have; every one by default
  rowOps?: readonly (string | { op: string; reply?: boolean; args?: JSONSchema; settleMs?: number })[]; // the machines' own commands
  decode(topic: string, payload: string, retained?: boolean): Inspection[];
  encode(ident: MachineIdent, command: MachineCommand): WireMessage[];      // [] when the machines lack the command
  receipt?(ident: MachineIdent, messageIds: string[]): WireMessage[];       // for machines that keep an outbox
}
```

- `decode` may return several events for one message. That is how a codec infers a receipt from a different event when the machines report no arrival. `Machines.genericCodec({ root, receiptFrom: 'started' | 'bound' })` does this for the generic protocol. `genericCodec({ root, rowOps })` declares the machines' own commands on the generic protocol, and reads a `cmd` naming one as valid.
- With `unitsPerDispatch: 1` the gateway sends one job per unit, claims the row once every job is accepted, and cancels the accepted jobs if any is refused.
- `topicFor` lays out the topics, for a protocol with its own levels (a direction before the machine, say). The layout begins with `{root}/{site}/{fleet}/`. The broker ACL and the stream subjects follow it. Without it the layout is `{root}/{site}/{line}/{address}/{channel}`.
- `dispatchOn: 'arrival'` is for machines that take work only for units they have scanned in. The job goes out once every unit of the row has arrived, and each unit carries the arrival event its receiver reported (`units[].arrival`), so `encode` can echo the receiver's own visit id.
- A reply is `accepted` (recorded), and a machine that prepares its jobs says so with `preparing: true` and later replies `completed` (ready) or `failed` under the same `cmdId`. A failure after acceptance ends the handoff as `dispatch-failed`. When no reply comes, the gateway asks the machine for its snapshot before deciding.
- `receipt` confirms the messages the gateway is done with, for machines that resend an event until it is confirmed. `decode` marks each such message with a `receiptId`. The ids go out per machine in batches of up to 100 after `MACHINE_RECEIPT_DELAY_MS`, including messages already applied. A message still waiting for its row is confirmed once it lands.
- `strict: true` holds a message with contract violations: it is confirmed, never acted on, and one `contract-violation` row shows it to the operator role. Without it, known fields are acted on and the violations are logged. A receiver's report that it read no id (`transfer-failed`, `failure: unreadable-id`, neither `unitId` nor `carrierId`) keeps the contract, so under a strict codec it reaches the operator as a `handoff-error` row rather than a violation.
- An alarm body may say `needsPerson: true`: the row is raised whatever the level, and the row's level stays the machine's. Stopping levels raise a row on their own.
- A snapshot needs only `mode`, `enabled`, `jobs` and `alarms`; `bootId`, `software`, `recipe` and `cycles` are read when present. A job event needs no `orderRef`; the row already knows its order. A codec for machines that spread these over several messages fills in what it has.
- An alarm body may name the catalog edition its code comes from, `catalog: { domain, key, version }`, with `version` an edition number or the label an edition carries (a catalog revision, say). The alarm row then carries it as a lookup ref, so the row reads the code's meaning as of that edition; a label no edition carries yet leaves the row's lookup unresolved, never the row uncreated.
- Event channels go to the durable stream and telemetry channels are read live. A machine reads its commands on the command channels. The broker ACL is rendered from these channels, so a codec with its own topics gets its own ACL. Unknown body fields are allowed and known ones are checked. Payloads may be up to 256 KB.
- `snapshotOnStart: true` is for machines that keep no retained state and report only what changes. The gateway asks each machine for a snapshot once it takes the fleet, so it learns every machine's current job before it acts on a change.
- `retainedAlarms: true` says active alarms stay retained on the broker until they clear, as in the line protocol. A gateway taking the fleet then reads every active alarm back, and an alarm row whose alarm is missing has cleared. Without it, a machine's snapshot lists its active alarms (`alarms`), and an alarm row whose alarm a snapshot the machine sends no longer lists resolves `cleared`; a snapshot read back from the broker is never used for this, since it may be older than the alarms. A snapshot with no `alarms` field clears nothing, so a codec whose machines report alarms only as they change leaves it off.
- Each alarm row is keyed, so a raise replayed to the same gateway or to the next one returns the row it raised before, open or ended, and raises nothing new. Under `alarmIds: 'recurring'` (the default) an alarm id can come back, and the key is `machine-alarm:{site}:{fleet}:{machine}:{alarmId}:{raisedAt}`; a raise with no `raisedAt` is not keyed. Under `alarmIds: 'occurrence'` an id names one occurrence: the key is `machine-alarm:{site}:{fleet}:{machine}:{alarmId}`, and a raise for an id whose row exists raises nothing, whatever its time. A keyed alarm row closes on the machine's clear, a resolve on the row or a resolve by metadata; `resolve-by-ids` passes over keyed rows, so it leaves an alarm row open.
- A receiver that reads only the carrier may report `arrived`, or `transfer-failed` with `unreadable-id`, with `carrierId` and no `unitId` or `jobId`. The gateway finds the unit an open handoff into that machine carries on that carrier.
- Each command reaches `encode` with `attempt`, how many times this gateway has sent that `cmdId`, `retry`, true when the machine may already have it (sent earlier, or its row existed before this gateway took the fleet), and `issuedAt`, when it was issued. `issuedAt` is the same on every send of a `cmdId`, by this gateway or the next: a dispatch or a command row takes the start of its validity round, any other command the time of its first send. A protocol with a retransmission flag sets it from `retry` and stamps its time from `issuedAt`, so a resend repeats the first attempt with only the flag changed; the generic envelope's `at` is `issuedAt`.
- When `encode` returns no messages, the machines have no such command. The gateway sends nothing and waits for nothing: a machine-command row resolves `unsupported`, and a cancel or snapshot the machines lack is logged as unsupported.
- `controlOps` names the line protocol's control ops the machines have (`start`, `stop`, `pause`, `resume`, `changeover`, `cancel`; all of them by default). A command row, the commands route and the dashboard's command menu offer only these, `snapshot` and the row ops.
- `rowOps` names the machines' own commands, beyond the control ops and `snapshot`, that a machine-command row may ask for. Each goes through `encode` with the row's `args` and the row resolves with the reply. An entry `{ op, reply: false }` is a command the machines never reply to: it is sent once and its row resolves `sent`. `args` is a JSON Schema the row's args must satisfy, checked with the same pass as a resolver form: the commands route answers 422, the gateway resolves the row `unsupported`, and the dashboard renders the fields. `settleMs` bounds the wait after a `preparing` reply (see [Commands](#commands)). Every entry names a non-empty op; the gateway refuses to start on a codec whose entries do not.
- `decode` marks a message that asks the host for an answer with `answer: { op, ref?, role?, withinMs?, workflow? }`, and one the host must only record with `notice: { ref?, role?, kind?, withinMs?, workflow? }` (see [Requests](#requests)). The answer goes out through `encode` with `respondingTo` set to `ref`; the generic codec carries it in the command body.
- A reply may carry `data`, an object such as a value the machine read; a command row's resolution holds it.
- A `ready` message says the machine can take one job now; a snapshot may say the same with `ready: true`. Only machines declared `paceBy: 'ready'` are paced by it.
- A `released` job event with `processed: false` says the unit passed through unprocessed; the next hop records the release itself.
- A reply may carry `code`, a string the machine chooses, beside its `reason` text. The gateway puts it on the row as `code`, on a command row's resolution and on a `dispatch-refused` or `dispatch-failed` handoff, so a workflow branches on the code and a person reads the reason.
- Presence may carry `sessionId`, one per connection, and `reason` on a goodbye. A presence with a new `sessionId` while the machine is online is a reconnect whose offline presence was never heard: the gateway asks for a snapshot, as it does when a machine comes back. An offline row records the `reason` the machine gave.

The generic protocol's topics are `{root}/{site}/{fleet}/{machine}/{channel}`. Every message is wrapped in `{ v, id, at, source, body }`.

| Channel | Purpose |
|---|---|
| `presence` (retained) | Birth and will, with the software version, a `sessionId` per connection, and on a goodbye the `reason` |
| `snapshot` (retained) | Mode, enabled, jobs and alarms; recipe, counters, software and boot id when the machine keeps them |
| `job` | Per unit: `queued`, `ready`, `arrived`, `bound`, `started`, `progress`, `finished`, `released`, `transfer-failed`, `withdrawn` |
| `alarm/<id>` (retained while active) | Raise, acknowledgement, clear (with who cleared it); `needsPerson: true` on an alarm of any level asks for a person |
| `telemetry` | Readings |
| `report/<name>` | Production, availability, inventory and other reporting, kept in the stream |
| `ready` | The machine can take one job now; `ready: false` withdraws it |
| `cmd` / `cmd/reply` | `dispatch`, `cancel`, `start`, `stop` (with `jobId`: that job, at a safe point), `pause`, `resume`, `changeover`, `ack-alarm`, `snapshot`; replies `accepted`, `completed`, `refused`, `failed`, with a `reason`, an optional `code` and optional `data`. Every command carries a `cmdId` (a repeat is answered, never run twice) and an expiry |

## Rows for people

| Row | Raised when | Resolved when |
|---|---|---|
| `line-alarm` | A stopping alarm (critical or emergency) is raised, or one the machine flags `needsPerson`, at the level the machine said. Keyed, so a replayed raise raises no second row | The machine clears it (with who cleared it). If a person resolves it first, the gateway sends `ack-alarm`, which a codec whose machines take no acknowledgment encodes to nothing |
| `machine-offline` | Presence goes offline past a debounce; the row's `reason` is the machine's, when its goodbye gave one | The machine is heard again |
| `machine-quiet` | A connected machine sends nothing for `MACHINE_QUIET_MS` | It is heard again |
| `contract-violation` | A strict codec decodes a message that breaks the contract. The row holds the raw message and the violations | A person resolves it |
| `handoff-error` (`unmatched-arrival`) | A machine reports an arrival no open handoff into it expects: a carrier no row carries, once every delivery has passed, or a read that found no id at all (`transfer-failed` with `failure: unreadable-id`, no unit, no carrier), at once. One row per machine and carrier, holding the raw arrival, so the unit is re-scanned or routed | A person resolves it; the next such arrival raises a row again |
| `quality-hold` | The example route's row for units a machine finished on hold (`sender-rejected` with `result: hold`), on the quality role | A person answers `release` (the hop runs again from the holding machine), `rework` with an optional `station` (the route runs again from that station), or `scrap` |
| `machine-request-overdue` | A machine request with `withinMs` is still unanswered after that long. One row per request, naming it | The request ends: answered, resolved or cancelled (`answered`) |
| `machine-registration` | In a fleet that learns addresses, an address claims a station bound to another address, or an address bound to one station claims another | A person resolves it with `{ decision: 'approve' }`, which binds the station to the claimant, or `reject` |

A replica taking a fleet listens for escalation events first and handles them once its read-back is done, so a row created meanwhile is still served. It reads back its learned addresses, its open handoff, command, request, alarm, offline, quiet, registration, hold and ready rows, the last ready each paced machine spent, each open handoff's arrivals, so the receiver holds those units again, and the line's recently resolved handoffs, so it knows the jobs they sent. It then reads the machines' retained state, so a clear or a return that happened while no gateway was listening still resolves its row. A machine that restarts with a new boot id gets its accepted jobs dispatched again under the same command ids, and, from the gateway that sent them, the ready jobs of rows that already ended whose units it still holds; jobs it lost that no row covers are logged as unrecoverable. An alarm id reused with a new raise time counts as a new alarm, unless the codec says ids name one occurrence.

## Machines and fleets on the dashboard

The dashboard shows Machines and Fleets under Monitor. They exist only when `start({ machines })` runs a surface: `GET /api/settings`, which is public, then carries `machines: { declared: n }`, the number of fleets this replica runs, and names no fleet; without a surface the key is absent and neither entry shows. Reading takes the ops tier (superadmin, admin type, or engineer); declaring fleets and changing machines takes an administrator. `/lines` paths redirect to `/fleets`.

**Machines** (`/machines`) lists every machine in every fleet, one row each: its tone (attention, at work, idle, out of service), its twin state, its condition (offline, quiet, alarms, escalations waiting on a person, out of service), the job it holds, what it holds and what waits for it, and at wider widths its fleet, process and attributes. A strip above counts machines by twin state; each count is a filter. Rows group under their fleet, process or state, or sort attention first; the filter band searches machine ids, addresses and attribute values, and narrows to a fleet or a process. The page refreshes from the event stream when a fleet changes, a gateway logs, or an escalation moves.

**A machine** (`/machines/:siteId/:fleetId/:machineId`) is a console. Its figures stay in view (state and how long it has held it, jobs in hand and waiting, open commands, condition, service). An open `machine-hold` shows in the condition with its reason, and a held machine needs attention, since it takes no work until the hold ends, and the header switches between four sections, carried in the URL (`?section=history`):

| Section | Shows |
|---|---|
| Now | The twin's open watch as facts (state, since, plate, serial, what ends it, the values kept so far), the other escalations open on the machine, and the command form |
| History | Every escalation that named it, newest first, filtered on the server by kind and status and paged; each row shows how it ended (what woke a watch, a handoff's receipt, a command's reply) and opens its facets and resolution in the side panel |
| Wire | Its own messages on the fleet's tape |
| Definition | Address, service, process and queue; queue depth, cycle, changeover and carrier; recipes; attributes; and the full definition |

An administrator edits the machine from a panel: address, description, service and attributes, saved as a machine-level change, or removes it after a confirmation inside the panel.

**Fleets** (`/fleets`) lists every fleet in the registry with how it is right now, searched and paged on the server. Each row carries the site and fleet, the machines with any offline or quiet in the warning tone, active alarms, rows waiting on a person, work in flight (handoff and command rows), whether this replica leads it, and at wide widths the machine chain and the source with its version. Lines needing attention sort first; the order can also be site and line, or recently changed. The filter band searches site, line, machine ids, processes, roles and addresses, narrows to one site (the sites give the index its facet, each with its lines and how many need attention), and keeps only lines that need attention. Until a search or a site narrows the page, rows group under a heading per site. On a narrow container the table folds into console cards. A panel declares a line from a JSON definition, edits and saves one already declared (the version you edited is sent, and a newer one on the server refuses the save), and retires it after a confirmation inside the panel.

**A fleet** (`/fleets/:siteId/:fleetId`) shows its machines above and the wire beneath. **Add a machine** opens the machine panel seeded from a machine already in the fleet, so its process, recipes, materials and timings come with it; name it, give its address and attributes, and save. The machines region lists the machines as tiles (presence ring, id, process and address, software, held units, open rows by kind, active alarms) or as rows (one dense line per machine in a list that scrolls within the region, with a search over id, process, role and address). The view picks itself by count, tiles up to twelve machines and rows beyond, and the choice can be overridden per line from the two icon buttons; "Needs attention" keeps only machines that are offline, quiet, alarmed or holding open rows. The wire is a boxed section beneath: its own filter band (machine, channel, direction, kind, violations only; folded behind one Filters button on a narrow container), the count shown and on the tape, pause (new arrivals wait while you read), clear, full screen, and "Watch on the event stream", which adds the line's wire to the shell's bottom event feed so the line stays watchable anywhere in the app. The tape keeps the newest two thousand events and scrolls inside its box; a row opens the event's record. Selecting a machine opens its panel and follows it on the tape until the chip beneath the band releases the filter. The panel holds the machine's last snapshot (address, software, since and last seen, boot and session ids, jobs, alarms, held units), its open rows with links, a timeline over a window of the rows that moved work to or from it, and three tools: ask for a snapshot (a `snapshot` command row), send a command (a control op, `snapshot`, or one the codec declares, with JSON args), and inspect a message (a dry run of a topic and payload, nothing applied). A replica standing by says so and keeps the tape live from the leader.

### The wire record

Every message a fleet's gateway reads, and every command, snapshot request and receipt it sends, is published as one event, `machine.wire.<site>.<fleet>.<machineId|unknown>.<in|out>` (on NATS `lt.events.machine.wire...`, tokens sanitized as escalation subjects are). The dashboard subscribes to `lt.events.machine.wire.<site>.<line>.>`. The event's `data` is the record:

```typescript
interface WireEvent {
  type: 'machine.wire'; siteId: string; lineId: string; machineId: string | null; address: string | null;
  direction: 'in' | 'out'; channel: string; topic: string; id: string | null; at: string; retained: boolean;
  kind: 'presence' | 'snapshot' | 'job' | 'alarm' | 'telemetry' | 'report' | 'cmd' | 'reply' | 'receipt' | 'unknown';
  event: string | null;    // job event, alarm raised/acked/cleared, command op, reply status, presence online/offline, snapshot mode
  summary: string;         // one line from the kind, the event and the ids the body names
  violations: string[];    // what the contract check found
  actions: { verb: 'claim' | 'accumulate' | 'resolve' | 'create-row' | 'refuse' | 'hold' | 'unmatched' | 'unreadable' | 'ack' | 'none'; rowId?: string; itemKey?: string; detail?: string }[];
  payload?: unknown;       // the raw wire payload; builders only, stripped before it reaches anyone else's browser
}
```

`actions` is what the gateway did with the message: the verbs it performed on rows, with the row ids (`claim`, `accumulate` with its `itemKey`, `resolve`, `create-row`), a verb Long Tail refused (`refuse`), a message held for a person under a strict codec (`hold`), one no row claimed after every delivery (`unmatched`; an arrival then goes to a person as a `handoff-error` row), one the codec or the planner could not read (`unreadable`), one admitted with nothing to do (`ack`), and `none` with a `detail` for everything else: a message waiting for its row, a dispatch or command that went out because of it (the send is its own `out` record), an address no station claims. A record of a message read back from the broker on taking the fleet says `retained: true`.

Telemetry messages are read live and are many: they join the wire record only with `MACHINE_WIRE_TELEMETRY=on`. The leader also keeps the fleet's last wire events in memory, readable over HTTP (`GET .../wire`, below), so a client outside the browser follows the tape without the event stream.

The gateway log is published the same way, `machine.log.<site>.<fleet>.<event>` with the entry's level and context, where `<event>` is the log event without its `machine_gateway.` prefix as one token (`dispatch-accepted`, `verb-row_not_visible`). The console log keeps every entry as before.

### Routes

| Route | Answer |
|---|---|
| `GET /api/machines/machines?q=&site=&fleet=&process=&state=&attention=&sort=&limit=&offset=` | The machine index, `MachineIndex`: one page of `MachineIndexRow` (definition, attributes, twin state, condition counted from pending escalations including open holds and the newest hold's reason, the job it holds; `people` counts handoff errors, contract violations, registrations and every escalation a twin parks with `machineState`) and `counts` by state across every filter but state. `state=none` keeps machines no twin watches; `sort` is `fleet`, `process`, `state` or `attention` |
| `GET /api/machines/lines/:siteId/:fleetId/machines/:machineId/history?status=&type=&limit=&offset=` | Every escalation that names the machine (`toMachine`, `fromMachine` or `machineId`), newest first, within the caller's read scope; `status=pending` for what is open now, `type` for one kind (`machine-watch`, `handoff`, `machine-command`) |
| `GET /api/machines/lines?q=&site=&attention=&sort=&limit=&offset=` | The index, `LineIndex`: one page of `LineIndexRow` (the `LineSummary` with its machines, process, role, address and the codec's `rowOps`; `source`, `version`, `enabled`, `updatedAt`; `leading` on this replica; and `health`: machines, and the pending rows counted as `offline`, `quiet`, `alarms`, `people` (handoff errors, contract violations, registrations), `handoff`, `command`, with `attention` when a machine is offline, an alarm is active or a person is needed), `total`, `sites` (every site with its lines and how many need attention), `limit`, `offset`. `q` searches site, line, machine ids, processes, roles and addresses (the first 200 characters count); `attention=true` keeps only lines that need it; `sort` is `attention` (default), `site` or `updated`, anything else 400; `limit` is 50 by default and 200 at most. 404 when `machines` is not declared at all |
| `PUT /api/machines/lines/:siteId/:fleetId` `{ definition: FleetDef, version? }` | Declares the fleet through the API (administrators): the definition is validated as `loadFleet` validates a file and must name the site and line in the path, stored with `source: api`, its roles applied, and the line run on every replica. A `version` names the version the caller last read; a different one is 409. Answers `{ line: LineIndexRow }`; 400 names what the definition lacks, a version that is not a whole number, or a site or line that is not a topic level |
| `DELETE /api/machines/lines/:siteId/:fleetId` | Retires the fleet (administrators): the registry row goes, every replica stops it, its roles and bot accounts stay. 204, or 404 when there is no such line or the path is not a site and line |
| `GET /api/machines/lines/:siteId/:fleetId` | `LineViewResponse`: the `LineView` from the replica leading the fleet (`takenAt`, each machine's link with online, since, last seen, software, boot and session ids, held units with the rows they came in on, open row counts by kind with the offline and quiet row ids, alarms with their rows, the last snapshot's jobs, and the contested claims waiting for a person), or `{ siteId, lineId, leading: false }` from a replica standing by. Both carry `summary`, the `LineSummary` (machines, roles, addresses and the codec's ops), so the Lines view reads the line from any replica |
| `GET /api/machines/lines/:siteId/:fleetId/wire?limit=&machine=&direction=&kind=&since=` | `LineWireResponse`: the fleet's last wire events from the replica leading it, newest first (`MACHINE_WIRE_WINDOW` of them kept, 500 by default and at most 500 per read), narrowed by machine, direction (`in`, `out`), kind and `since` (ISO 8601); builders read each event's `payload`, everyone else the record without it, as on the event stream. A replica standing by answers `leading: false` and no events. A test harness or a vendor's driver reads the tape here with a token and nothing else |
| `POST /api/machines/lines/:siteId/:fleetId/inspect` `{ topic, payload, retained? }` | A dry run on the leader: what the codec reads (`kind`, `event`, `summary`, `inspections`, `violations`) and the actions the gateway would take, planned on a copy of its state. Nothing is applied and no row is created; 409 on a replica that is not leading |
| `POST /api/machines/lines/:siteId/:fleetId/machines/:machineId/commands` `{ op, args }` | Parks a `machine-command` row on the machine's role as the caller, so that role's write access decides, and answers `{ rowId }`. `op` is a control op, `snapshot`, or one the codec declares (400 otherwise); an unknown machine is 404 |

Declaring a fleet from a shell:

```bash
curl -X PUT http://localhost:3000/api/machines/lines/site-2/line-1 \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"definition\": $(cat fleet.json)}"
curl "http://localhost:3000/api/machines/lines?q=press&attention=true" -H "authorization: Bearer $TOKEN"
curl -X DELETE http://localhost:3000/api/machines/lines/site-2/line-1 -H "authorization: Bearer $TOKEN"
```

Each replica answers the index and the fleet's summary; only the leader of a fleet holds its state. A request-reply to the leader, so any replica can serve the live view and the dry run, and a per-fleet runtime switch for telemetry on the wire are the next steps.

### MCP

The built-in `long-tail-machines` server offers the same surface to agents, gated as the routes are: `list_machine_lines` (the index with health, search, site and attention filters, sort and paging; `declared: false` without a surface), `get_machine_line` (one line as its leader sees it or standing by, with its summary and command ops), `inspect_machine_message` (the dry run), `send_machine_command` (parks a `machine-command` row on the machine's role as the caller), and for administrators `declare_machine_line` (versioned; a stale version is a conflict) and `retire_machine_line`. Read-scoped callers see the three reads only. See [MCP](mcp.md#machines-server).

## Topology and identity

```
 machines ──MQTT, TLS, client cert──▶ machine broker ──bridge──▶ NATS with JetStream
                                         (Mosquitto)              (Long Tail's messaging, or a site NATS)
                                              ▲                        ▲
                                              └── gateway (commands)    └── gateway (streams, read only)
```

- **Machines:** each machine logs in over MQTT 3.1.1 or 5 with its own certificate; the CN (`{site}-{fleet}-{address}`) is its username. The broker ACL lets it write only its own channels and read only its own commands. The line controller may command every machine on the line.
- **Durable streams:** the bridge carries the fleet's topics one way into NATS, where only the bridge may publish them. JetStream keeps `LINE_EVENTS` (30 days) and `LINE_TELEMETRY` (3 days). The gateway reads through a durable consumer, `<controller>-events`, and may publish only JetStream requests and acks for its own streams and consumer, and delete that one consumer; it cannot delete or purge a stream. A consumer whose subjects no longer match the line (the line changed protocol) is made again at the stream's newest message rather than moved, so a position in another protocol's messages is never carried over. A consumer that can deliver nothing more (its stream or itself gone, the server silent) ends the leader's turn: the gateway stops, the line contends again and ensures its streams anew, so no line leads a wire it cannot read.
- **One site, several codecs:** the streams are ensured with the subjects of every codec the surface runs on the site, sorted, so fleets on different roots share `LINE_EVENTS` and `LINE_TELEMETRY` whichever fleet starts first or last, and two lines starting together on an empty JetStream agree on the stream (the create that loses the race updates instead); a gateway whose consumer the stream would feed nothing, or whose consumer did not follow its fleet, refuses to start and says which subjects are missing.
- **Where the streams live:** by default in Long Tail's messaging ([events](events.md#messaging)), whose NATS server must run JetStream. The bridge then logs in to that server's edge account for the fleet (`Machines.edgeAccountFor`), which may publish only the line's subjects, so the edge reaches nothing of Long Tail's. With `MACHINE_SITE_NATS_URL`, the streams live instead in a NATS server of the site's own (`Machines.renderSiteConf`), and Long Tail's NATS stays inside Long Tail. Either way the gateway reads the same streams under the same consumer name.
- **Escalation events:** the gateway inside Long Tail reads them in process. A standalone gateway subscribes to them over Long Tail's messaging.
- **Commands:** the gateway publishes commands to the machine broker at QoS 1, so they queue for a machine that is away.
- **Bot accounts:** in Long Tail each machine is a bot account on its station and receiver roles, so `claimed_by` and `resolved_by` name the machine. The controller bot holds those roles and the operator role, and raises the operator rows. The bots are member accounts with no password, under names the fleet derives; the fleet will not start while a person's account holds one of those names.
- **Rows are the authority:** an escalation event only tells the gateway which row to look at. It reads the row back as the controller and acts on the stored role, status and metadata. A row on a role the controller does not hold, or an event its stored row contradicts, does nothing.
- **Roles carry the access:** dispatching to a machine or commanding one means parking a row on that machine's role, so Long Tail's role access decides who can. The gateway acts on a handoff into a machine only on that machine's role, and on a handoff to a person only on a receiver role. A row commands only the machine whose role it is on: cancelling a handoff withdraws the receiver's dispatch, and the sender's job is stopped only by a `cancel` command row on the sender's role.
- **Rendering:** `Machines.renderSiteConf`, `renderMosquittoConf` and `renderMosquittoAcl(fleets, codec)` render the configuration from one fleet or several on the same broker and site NATS: one bridge identity per fleet, one gateway user allowed every fleet's streams, and each fleet's stations and controller in the ACL. The ACL takes its topics from the codec's channels. Fleets on different protocols pass a resolver instead of one codec, `renderMosquittoAcl(fleets, (line) => codecOf(line))`, and a `root` resolver to `renderSiteConf` and `renderMosquittoConf`, so each fleet's bridge, subjects and ACL follow its own codec.
- **Machines that host their own broker:** the machine broker connects out to each machine's broker with a Mosquitto bridge, carrying the machine's messages in and its commands out under the machine's level of the fleet's topics, and its codec reads them there. The bridge's notification topic, kept on the machine broker, is the machine's presence. `examples/workflows/bambu-printer` does this for 3D printers, with a simulated printer (`--profile bambu-sim`) for running it without one.

### Learned addresses

A fleet with `addressing: 'learned'` names its stations and lets each machine tell it who it is, so a machine can be commissioned, moved or replaced without editing the fleet.

- **The claim:** every message carries the machine's address (its topic level, which the broker ties to its certificate) and the station it says it is. A codec reports that station as the inspection's `claim`; the line protocol carries it as the envelope's `source.station`.
- **First contact binds:** a station with no address yet is bound to the first address that claims it. The gateway logs it, keeps it in its `AddressBook`, and sends the station's waiting work. Until then, handoffs into the station wait in its role queue, and command rows for it resolve `unsupported`.
- **A person settles a disagreement:** a claim on a station already bound to another address, or by an address bound to another station, raises one `machine-registration` row on the operator role. The claimant's messages have no effect, and get no receipt, until a person approves it. Approval binds only a claim the gateway has heard from that address since it took the fleet, for a station that learns its address; any other approval is logged (`machine_gateway.address.refused`) and changes nothing, and the claimant's next message raises a new row.
- **Where bindings live:** in process, on each station's bot account as the user property `machineAddress`; `MemoryAddressBook` otherwise. A replica taking the fleet reads them back before it sends anything.
- **Broker access:** stations that learn their address get no broker user of their own. `renderMosquittoAcl` writes `pattern` rules on `%u`, so every certificate may use the channels under its own name; each machine's certificate common name must therefore be its address.
- **Mixed addressing:** a station that declares `address` in a learning fleet keeps it; claims on that station are ignored, and the gateway knows it only on its declared address. `renderMosquittoAcl` denies that station's channels to a certificate named for its address, which the `pattern` rules would otherwise grant.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `MACHINE_TRANSPORT` | | `nats` (durable streams) or `mqtt` (any MQTT broker, no replay beyond the session) |
| `MACHINE_ESCALATION_FEED` | `in-process` inside Long Tail, `core` for a standalone gateway | Where escalation events come from; `core` subscribes over Long Tail's messaging, or to `NATS_URL` with `NATS_TOKEN` when the gateway has none |
| `MACHINE_TOPIC_ROOT` | `line/v1` | The generic codec's root |
| `MACHINE_FLEET_CONFIG` | | The fleet JSON files, one path or several separated by commas; each fleet once per site |
| `MACHINE_SITE_NATS_URL`, `_USER`, `_PASSWORD` | | A site NATS of its own for the streams; unset, `nats` keeps them in Long Tail's messaging |
| `MACHINE_MQTT_URL`, `_PROTOCOL` | `_PROTOCOL` 5 | Machine broker, for commands and retained reads; 4 for a broker that speaks only MQTT 3.1.1. Under 5 the gateway subscribes retain-as-published, so the contract checks that presence and snapshots are retained |
| `MACHINE_MQTT_CA`, `_CERT`, `_KEY` | | TLS files; `{clientId}` in a path picks each identity's certificate |
| `MACHINE_REPLY_TIMEOUT_MS` | `5000` | Wait for a command reply |
| `MACHINE_DISPATCH_ATTEMPTS` | `3` | Tries per command before giving up |
| `MACHINE_DISPATCH_TTL_MS` | `600000` | How long a dispatch stays valid at the machine |
| `MACHINE_OFFLINE_DEBOUNCE_MS` | `15000` | Offline this long before a row |
| `MACHINE_QUIET_MS` | `90000` | Silent this long before a row; `0` turns it off |
| `MACHINE_RECEIPT_DELAY_MS` | `250` | How long confirmed message ids gather before a receipt goes out |
| `MACHINE_LIFECYCLE` | `off` | `on` notes each job's start, progress steps and pauses on the row that holds it; a handoff with its own `metadata.watch` takes those items instead |
| `MACHINE_PROGRESS_STEP` | `25` | With lifecycle notes on, progress is noted each time it crosses this many percent; `0` notes none. A watch's progress `take` uses it unless it sets `step` |
| `MACHINE_WIRE_TELEMETRY` | `off` | `on` publishes telemetry messages on the wire record too ([the wire record](#the-wire-record)) |
| `MACHINE_WIRE_WINDOW` | `500` | How many of a fleet's last wire events its leader keeps for `GET .../wire` |
| `MACHINE_CODEC_MODULE` | | Development server only: a module whose `createCodec(fleet)` speaks the machines' protocol, for a single fleet |

## Testing a codec or adapter

A host proves its codec and row adapter against the real gateway in memory. The package provides the in-memory transports (`Machines.MemoryBroker`, `MemoryMachineBus`, `MemoryEscalationFeed`), and `@hotmeshio/long-tail/build/services/machines/testing` provides an in-memory Long Tail (`FakeLongTail`, with claim rules and simulated outages), a recording log and `until`. The test plays the machine: it answers the commands the gateway sends and publishes the messages a machine would, for example ones captured from a real machine or a simulator.

```typescript
import { Machines } from '@hotmeshio/long-tail';
import { FakeLongTail, until } from '@hotmeshio/long-tail/build/services/machines/testing';

const fleet = Machines.loadFleet('./fleet.json');
const codec = myCodec;

// 1. Broker, escalation feed, Long Tail and the gateway, all in memory
const broker = new Machines.MemoryBroker({ redeliverMs: 5 });
const feed = new Machines.MemoryEscalationFeed(broker);
const lt = new FakeLongTail(feed);
const gateway = new Machines.MachineGateway({
  bus: new Machines.MemoryMachineBus(broker, Machines.lineFilter(codec.root, fleet.siteId, fleet.fleetId)),
  feed, lt, line: Machines.fleetLine(fleet), codec, rows: myRows,
  settings: { topicRoot: codec.root, replyTimeoutMs: 50, dispatchAttempts: 2, offlineDebounceMs: 10, dispatchTtlMs: 60_000, quietMs: 0 },
});
await gateway.start();

// 2. Play the machine: see what the gateway sends, answer as the machine would
broker.connect('bond-cell-1');
broker.subscribe('bond-cell-1', myCommandTopic('bond-cell-1'), (msg) => broker.publish(myReplyTopic, myAcceptedReply(msg)));

// 3. Park a row the way a workflow step would, publish the machine's report, read the outcome
const row = lt.parkRow({ type: 'station-step', role: 'bond-cell', metadata: { /* the host's own facets */ } });
await until(() => lt.rows.get(row.id)?.assigned_to === 'bond-cell-1', 2_000);
broker.publish(capturedArrival.topic, capturedArrival.payload);
expect((await lt.ended(row.id)).resolver_payload).toMatchObject({ received: true, receiver: 'bond-cell-1' });
```

The same rig covers the unhappy paths: cut the machine off the network for `no-reply`, drop only its replies to see the snapshot keep the job, answer with a refusal for `dispatch-refused`, publish a not-ok finish for `sender-rejected`, or stop and start the gateway to prove a takeover reads its rows back.
