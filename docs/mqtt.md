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

Long Tail sites run Mosquitto as the broker. Long Tail works with MQTT 3.1.1 and MQTT 5.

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

## Identity and access

Each machine connects over TLS with its own client certificate. The certificate's common name is its username. The broker's access list lets each machine publish only under its own topics and read only its own commands. Only the gateway may command every machine in its fleet.

## Where Long Tail fits

```
 machine ──publish (QoS 1)──▶ broker ──bridge──▶ durable stream ──▶ gateway ──▶ escalations ──▶ workflows wake
 machine ◀──command (QoS 1)── broker ◀──────────────────────────── gateway ◀── escalations ◀── workflows ask
```

The gateway is the only Long Tail process that speaks MQTT. Workflows never subscribe to a topic. They park escalations, and the gateway listens and acts for them. [Machines](machines.md) describes that model.
