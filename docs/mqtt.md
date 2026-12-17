# What is MQTT

MQTT is the messaging protocol most machines speak: printers, presses, sensors, robots. Long Tail listens to it and sends commands over it. This page covers the parts of MQTT that machine work relies on. [Machines](machines.md) shows how Long Tail turns that traffic into escalations.

## A broker in the middle

Every machine keeps one connection open to a **broker**, a server that routes messages. A machine **publishes** a message to a **topic**, and the broker delivers it to every client **subscribed** to that topic. Machines never talk to each other directly, and a publisher never knows who is listening.

A topic is a path of levels separated by `/`:

```
line/v1/site-1/printers/p1s-01/job
```

A subscription names a topic, or a filter over many: `+` matches one level and `#` matches the rest.

| Filter | Matches |
|---|---|
| `line/v1/site-1/printers/p1s-01/job` | That one topic |
| `line/v1/site-1/printers/+/job` | Job messages from every printer in the fleet |
| `line/v1/site-1/printers/#` | Everything the fleet publishes |

The payload is bytes. The machines Long Tail works with send JSON.

A Long Tail site runs NATS as its broker: NATS serves MQTT 3.1.1 to the machines and keeps their sessions, queued messages and retained topics in JetStream. Long Tail also works with any MQTT 3.1.1 or MQTT 5 broker.

## Retained messages hold current state

A message published with the **retain** flag stays on the broker as the last message on its topic. Each new subscriber receives it at once. Machines retain what describes them right now:

- their presence (online or offline);
- their snapshot (mode, jobs, alarms);
- each active alarm, until it clears.

A gateway that starts or restarts reads every machine's current state the moment it subscribes, without asking each one.

## The last will reports a lost connection

When a machine connects, it gives the broker a **will**: a message the broker publishes for it if the connection drops without a goodbye. Machines publish a retained `online` presence when they connect and register a retained `offline` presence as their will. A machine that loses power still reports that it went offline, and the retained presence always says where it stands.

## Quality of service

Each message is sent at a **quality of service** (QoS) level. It says how hard MQTT works to deliver it:

| QoS | Delivery | Cost | Long Tail uses it for |
|---|---|---|---|
| 0 | At most once. Sent once, never acknowledged; lost if the connection drops on the way | Lowest | Telemetry readings. The next reading replaces a lost one |
| 1 | At least once. Repeated until the receiver acknowledges it; the receiver may get a copy twice | One acknowledgement | Job events, alarms, presence, commands and replies |
| 2 | Exactly once, by a four-step handshake | Two round trips | Nothing. QoS 1 with message ids does the same job (below) |

QoS applies to each leg separately: machine to broker, then broker to subscriber. A message arrives at the lower of the two levels. The gateway subscribes at QoS 1, so a QoS 1 message from a machine reaches it at QoS 1.

### Duplicates are harmless

QoS 1 can deliver a message twice, so every message carries an id, and every effect it has in Long Tail happens once:

- A command carries a `cmdId`. A machine that receives the same `cmdId` again answers it without running it a second time.
- An escalation the gateway parks for a machine message (an alarm, a request, a ready) is keyed by the machine and the message, so a second copy parks nothing new.
- An event added to an escalation as an item is keyed, and the same key is added only once.

QoS 1 plus ids gives each message one effect.

## Sessions queue messages for a client that is away

A client that connects with a **persistent session** asks the broker to remember its subscriptions and keep QoS 1 messages for it while it is disconnected. Machines and the gateway both connect this way. A command sent to a printer that is rebooting waits at the broker and arrives when the printer reconnects. A command also carries an expiry, so one that waits too long is refused, never run late.

## History lives in a stream

The broker keeps only the last retained message on each topic and the messages queued for absent clients. It keeps no history. Long Tail bridges every machine event from the broker into a durable NATS JetStream stream:

| Stream | Holds | Kept for |
|---|---|---|
| `LINE_EVENTS` | Job events, alarms, presence, snapshots, replies | 30 days |
| `LINE_TELEMETRY` | Readings | 3 days |

The gateway reads events through a durable consumer, which keeps its place in the stream. A gateway that stops and starts again carries on from the first message it had not finished, so nothing a machine said while the gateway was down is lost.

## A broker on several nodes

A site that runs on more than one node runs one NATS server on each, joined as a cluster, with `mqtt { stream_replicas: 3 }`. JetStream then keeps every session, queued message and retained topic on all three, and a client that reconnects to any node resumes its session there. Give every client the list of nodes: an MQTT URL or a NATS URL may be a comma-separated list (`mqtt://node-a:1883,mqtt://node-b:1883,mqtt://node-c:1883`), and the client fails over across them.

## Devices that host their own broker

Some devices run their own MQTT broker and expect the site to connect to them; a Bambu printer in LAN mode is one. NATS does not dial out, so `Machines.DeviceBridge` does it. For each device it holds a session on the device's broker and one on the site's, copies the device's topics across in both directions, and keeps a retained presence topic on the site: `1` while the device answers and `0` while it does not, with `0` as the will of its site session.

A fleet whose machines host their own broker declares them on its codec, as `bridged`. The fleet's gateway runs their bridge while it leads the fleet, so the bridge moves to another node with the gateway, and a codec made from the fleet follows it as machines join and leave. The site session keeps the same client id on every node and republishes presence on an interval, so a late will from a node that died is corrected.

A bridge can also run on its own, leading through its own advisory lock:

```ts
const bridge = new Machines.DeviceBridge({
  site: { url: 'mqtt://nats:1883', protocolVersion: 4 },
  leadershipKey: 'lt-device-bridge:site-1/printer',
  clientIdPrefix: 'site-1-printer-bridge',
  devices: [{
    key: 'PRN-001',
    remote: { url: 'mqtts://10.0.0.21:8883', protocolVersion: 4, username: 'bblp', password: accessCode, verifyServer: 'chain', caFile },
    inbound: [{ remote: 'device/PRN-001/report', local: 'line/v1/site-1/printer/PRN-001/report' }],
    outbound: [{ local: 'line/v1/site-1/printer/PRN-001/request', remote: 'device/PRN-001/request' }],
    presence: 'line/v1/site-1/printer/PRN-001/bridge',
    onUp: (send) => send('device/PRN-001/request', JSON.stringify({ pushing: { command: 'pushall' } })),
  }],
});
bridge.start();
```

`verifyServer: 'chain'` checks the device's certificate against its CA but not its host name, for a device whose certificate names its serial. Requests that arrive while a device is down are dropped, not queued: the gateway resends what is still open when the device's state comes back. The device's messages reach the site at QoS 1, so a subscriber's persistent session holds them across its own reconnect. `onUp` runs each time the device's broker comes up and again each time the bridge's site session returns, so a device that reports only changes is asked for its full state and the site misses none of them.

## Identity and access

Each machine connects over TLS with its own client certificate. The certificate's common name is its username. The broker's access list lets each machine publish only under its own topics and read only its own commands. Only the gateway may command every machine in its fleet.

## Where Long Tail fits

```
 machine ──publish (QoS 1)──▶ broker ──bridge──▶ durable stream ──▶ gateway ──▶ escalations ──▶ workflows wake
 machine ◀──command (QoS 1)── broker ◀──────────────────────────── gateway ◀── escalations ◀── workflows ask
```

The gateway is the only Long Tail process that speaks MQTT. Workflows never subscribe to a topic. They park escalations, and the gateway listens and acts for them. [Machines](machines.md) describes that model.
