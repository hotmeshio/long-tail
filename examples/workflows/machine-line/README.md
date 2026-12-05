# Machine line: one factory, automated and manual

A factory floor of machines that speak MQTT, run by durable workflows. The start config declares the machines as a fleet. The fleet's gateway is the bridge to the MQTT broker: it hears every message the machines send and sends every command they receive. A workflow parks an escalation on a machine's role, a job to run, a command, or a watch, and the gateway serves it as that machine. A person works the same escalations on the dashboard, so one workflow can mix machines and people. The model is in [docs/machines.md](../../../docs/machines.md), and the MQTT basics are in [docs/mqtt.md](../../../docs/mqtt.md).

## The factory

[`factory-fleet.json`](factory-fleet.json) declares the fleet:
- two print cells (`print-01`, `print-02`);
- a conveyor (`convey-01`) that seats prints on a carrier plate;
- bond (`press-01`), finish (`cut-01`) and optical inspect (`inspect-01`);
- a person at `inspector`, where every route ends.

Each machine has a `queueDepth` of 4, so a burst of orders waits in the role queues and each machine holds at most four jobs.

[`route-manifests.json`](route-manifests.json) runs it two ways:

| Manifest | Stations |
|---|---|
| `automated` | `print-01` → `convey-01` → `press-01` → `cut-01` → `inspect-01` → person at `inspector` |
| `manual` | `print-02` → person at `harvester` (takes the prints off the plate, bags them) → `bonder` → `finisher` → `inspector` |

Both are the same `machineUnitRoute` workflow walking a list of stations. Each hop parks one job escalation (a `handoff`) on the receiving station's role and waits for it:
- On a machine's role, the gateway sends the job, claims the escalation as the machine, and resolves it when the units arrive.
- On a person's role, someone resolves it on the dashboard.

Minting one manifest or the other per order runs a share of orders automated.

```
 workflow            escalations                    gateway                  machines
 ────────            ───────────                    ───────                  ────────
 handoff(cut) ─────▶ handoff on line-trim ─created─▶ dispatch ──cmd────────▶ cut-01
                                                              ◀─cmd/reply─── accepted
                     claimed by cut-01   ◀──claim──
                     item released:U1    ◀──add────◀─job finished──────────── press-01
                     item arrived:U1     ◀──add────◀─job arrived───────────── cut-01
 ◀── received ────── resolved by cut-01  ◀─resolve─
```

A job that ends without a receipt (refusal, no reply, jam, wrong carrier, unreadable id, reject, timeout) parks an escalation on the route's `operatorRole`, which the driver sets to the fleet's `roles.operator` (`line-operator` by default), where the gateway also parks alarms. Its `decisions` facet lists what the operator may choose:
- For a failure in the move itself, the units are still at the stations: `retry` sends the same hop again as a new job, `manual` hands them to a person from where they stopped, and `scrap` ends the route.
- When the sender finished the units as reject, scrap or rework, they leave the route: the escalation offers `manual` (a person takes them from the sender) and `scrap`. Any other answer parks a new escalation that says so.
- When the sender finished the units on hold, an escalation on the route's `qualityRole` (`line-quality` by default) asks for `release` (the hop runs again from the holding machine), `rework` with an optional `station` (the route runs again from that station, the units carried there from the holding machine) or `scrap`. With `dispositionOp` set to the command the fleet's codec declares for it, the decision also goes to the holding machine as a command escalation on its role. The mock's `disposition` drill (`{ unitId, decision }`) plays the person who lets a held unit go.
- A cancelled job first stops the sender's job with a `stop` command escalation on the sender's role, so the units come to rest there, then asks the operator. A partial arrival withdraws the receiver's job with a `cancel` command, since a job that not every unit reached never started.

A route can also keep each job's progress on its escalation: its `watch` input (`take` and `aggregate`) goes on every job into a machine as `metadata.watch`, and the gateway adds the events it names as items. The [Bambu printer example](../bambu-printer/README.md) uses it for each print.

## Run it

```bash
docker compose -f docker-compose.yml -f docker-compose.nats.yml -f docker-compose.machines.yml up -d --build
npm run machine:line                      # every route automated
MIX=50 UNITS=8 npm run machine:line       # half automated, half manual, same factory
FAULT=jam npm run machine:line            # a jam at the first machine; the operator retries
```

The machines override runs two sites on one broker and one site NATS, each with its own fleet: the factory (`site-1/line-1`, [`factory-fleet.json`](factory-fleet.json)) and the south site (`site-2/line-1`, [`factory-fleet-south.json`](factory-fleet-south.json), three machines). The development server's start config loads both fleet files from `MACHINE_FLEET_CONFIG`; Long Tail runs a gateway for each, and the dashboard's Fleets page lists them. The override adds:
- `machine-site`: development certificates for every fleet's machines, controller and bridge, plus `site.conf`, `mosquitto.conf` and the broker ACL, all rendered from the fleets into the gitignored `deploy/machine-site/`;
- `site-nats`: JetStream for the fleets' topics, a server of its own;
- `machine-broker`: Mosquitto, MQTT 5 with client certificates, one bridge per fleet into `site-nats`;
- `machine-mock`: the simulated factory, with drills on `:8090`;
- `machine-mock-south`: the simulated south site, with drills on `:8091`.

The driver runs one fleet at a time. Point it at the south site with its own manifests and drill server:

```bash
MACHINE_FLEET_CONFIG=examples/workflows/machine-line/factory-fleet-south.json \
MACHINE_MANIFESTS=examples/workflows/machine-line/route-manifests-south.json \
SIM_URL=http://localhost:8091 npm run machine:line
```

The driver mints routes from either manifest and plays the people:
- At each person's station, it waits until the gateway has recorded the sender's release of every unit, then takes the units off and receives them.
- It clears alarms as a technician.
- It decides failed jobs as the operator (`DECIDE=retry|manual|scrap`).

`FAULT` is one of `jam`, `incomplete`, `carrier_mismatch`, `unreadable`, `stall`, `reject`, `hold`, `estop`, `offline`, and `FAULT_AT` picks the machine. At the end the driver reports each route's hops and, per manifest, how many routes completed and were received at the inspector.

Adding the override to a stack that already ran needs `up -d --build -V` once, so the containers pick up the `mqtt` dependency. When a host port is taken, set `LT_NATS_PORT` and point the driver at it with `NATS_URL`.

### Learned addresses

`docker-compose.machines-learned.yml`, layered on the machines override, runs the same factory as a fleet that learns its addresses:

```bash
docker compose -f docker-compose.yml -f docker-compose.nats.yml -f docker-compose.machines.yml \
  -f docker-compose.machines-learned.yml up -d --build
```

- Each mock machine speaks as its permanent address from [`factory-fleet-addresses.json`](factory-fleet-addresses.json) (`MACHINE_FLEET_ADDRESSES`), with a certificate whose common name is that address.
- `machine-site` renders `fleet.json`, the fleet file the start config loads (stations only, `addressing: "learned"`), and an ACL of `pattern` rules on `%u`. This run is the factory alone; the south mock stays out of it.
- Long Tail binds each station to the machine that claims it as its first messages arrive, and keeps the binding on the station's bot account. The driver and its drills run unchanged.

## Layout

| Path | What it holds |
|---|---|
| [`factory-fleet.json`](factory-fleet.json), [`factory-fleet-south.json`](factory-fleet-south.json), [`demo-fleet.json`](demo-fleet.json) | The factory's fleet, the south site's fleet, and the small three-machine fleet the tests use |
| [`factory-fleet-addresses.json`](factory-fleet-addresses.json) | Each factory station's machine address, for the learned-address run |
| [`fleet.ts`](fleet.ts) | Reads fleet files for the mock, the site setup and the tests |
| [`route-manifests.json`](route-manifests.json), [`route-manifests-south.json`](route-manifests-south.json), [`manifests.ts`](manifests.ts) | The two manifests per site, the roles people work, the even percentage split |
| [`workflows/`](workflows/) | `machineUnitRoute` and its pure route planning (machine and person steps); `machineCommand`, one step that asks a machine to start, stop, pause, resume or change over; `watchMachine`, one step that watches a machine until its `until` holds |
| [`site/setup.ts`](site/setup.ts) | Certificates and broker configuration for the compose run |
| [`mock/`](mock/) | The simulated machines, speaking the generic protocol, with drills for jams, refusals, outages and restarts; [`mock/main.ts`](mock/main.ts) runs them as a process |
| [`gateway/main.ts`](gateway/main.ts) | The gateway as its own process over the HTTP API, for the compose file's `standalone-gateway` profile |

The machinery ships in the package: `lib/machines` (protocol, codec, transports, streams, broker configuration) and `services/machines` (gateway, escalation types, roles, identities, and an in-memory Long Tail for tests). The simulated machines stay here, with the example.

Tests:
- unit tests in `tests/lib/machines/`, `tests/services/machines/` and `tests/examples/machine-line/`;
- the workflow on the real orchestrator in `tests/workflows/machine-unit-route.test.ts`;
- end to end against the machines override in `tests/integration/machine-line.test.ts`.
