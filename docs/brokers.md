# Brokers

A broker is a loop that matches escalations. Work that needs a provider waits as an escalation in one role. A provider that is free waits as an escalation in another. The broker reads both queues, decides which need goes to which provider, and writes the match. The workflows on each side wake and carry on.

A print cell is the usual shape: orders wait in `print-demand`, idle printers wait in `printer-fleet`, and a printer broker pairs them under whatever policy the site sets.

## Declare a broker in the start config

```typescript
import { start } from '@hotmeshio/long-tail';

await start({
  // ...database, workers, roles
  brokers: [
    {
      name: 'printer',
      roles: ['print-demand', 'printer-fleet'],
      run: async ({ lt, signal }) => {
        const needs = await lt.escalations.listAvailable({ role: 'print-demand', limit: 20 });
        const offers = await lt.escalations.listAvailable({ role: 'printer-fleet', limit: 20 });
        let matched = 0;
        for (const [need, offer] of pair(needs.data.escalations, offers.data.escalations)) {
          if (signal.aborted) break;
          const result = await lt.escalations.bind({
            need: { id: need.id, metadata: { serialNumber: offer.metadata.serialNumber } },
            offer: { signalKey: offer.signal_key, payload: { orderId: need.metadata.orderId } },
            assignee: offer.metadata.serialNumber,
          });
          if (result.data?.bound) matched += 1;
        }
        return { counts: { matched }, again: needs.data.escalations.length === 20 };
      },
    },
  ],
});
```

`run` is one pass, and `pair` is the site's policy: which need goes to which offer. A pass reads escalations, writes escalations and returns. Everything a pass needs to know lives in the queues, so a pass can stop at any point and the next one picks up from what the queues say.

| Field | Default | What it sets |
|---|---|---|
| `name` | required | Unique. Names the bot, the status row and the log lines |
| `run` | required | One pass. Receives `{ name, lt, signal, logger, wokenBy }` |
| `roles` | `[]` | Queues the broker works. Its bot holds them with read and write over every escalation, and events on them wake the loop |
| `every` | `'30s'` | Longest wait between passes when nothing wakes the loop |
| `minGap` | `'1s'` | Shortest time between the starts of two passes. Wakes that land inside it fold into the one pass that starts when it ends |
| `timeout` | `'30s'` | Longest one pass may run. `signal` aborts when it passes |
| `backoff` | `{ min: '1s', max: '1m' }` | Wait after a failed pass. Doubles from `min` to `max` and resets on the first good pass |
| `executeAs` | `broker-<name>` | External id of the bot the broker acts as, created at startup. A fleet's governor defaults to the fleet's account |

A broker that serves one fleet can be declared on the fleet instead, as one of its `governors` ([Governors](machines.md#governors)). It is the same object and runs the same way.

A pass returns `{ again, counts }`, both optional. `again: true` asks for another pass after `minGap`, for a pass that found more work than it took. `counts` are free-form counters shown on the dashboard.

## One container runs the brokers

Every container that declares brokers competes for one Postgres session lock. The holder runs every broker; the others stand by and take over within seconds when the holder stops. A read-only container declares brokers for the dashboard and runs none.

A pass starts for one of five reasons, passed as `wokenBy`:

| `wokenBy` | When |
|---|---|
| `start` | The container took the lock |
| `event` | An escalation changed in one of the broker's roles on this container |
| `interval` | `every` passed with nothing else waking the loop |
| `again` | The last pass returned `again: true` |
| `retry` | The last pass failed and the backoff wait ended |

Events make a broker quick; the interval makes it complete. A burst of a hundred events inside `minGap` starts one pass.

## Claim for someone else

`claim` takes two optional fields. With either one present, the claim is a single guarded statement over the roles the caller holds with write over every escalation.

```typescript
await lt.escalations.claim({
  id,
  durationMinutes: 10,
  assignee: 'P1S-0042',                 // external id; the caller when omitted
  metadata: { serialNumber: 'P1S-0042' }, // merged in the same write
});
```

One caller wins. The others receive 409. The same call over HTTP is `POST /api/escalations/:id/claim` with `assignee` and `metadata` in the body.

## Bind a need to an offer

`bind` writes a match in two guarded steps: it holds the need for the provider, then resolves the provider's offer with the need's id added to the payload as `needId`.

```typescript
const result = await lt.escalations.bind({
  need: { id: needId, holdMinutes: 5, metadata: { serialNumber } },
  offer: { signalKey, payload: { orderId } },
  assignee: serialNumber,
});
```

| Result | Meaning |
|---|---|
| `{ bound: true, need, offer }` | The need is held for the provider and the offer resolved |
| `{ bound: false, reason: 'need-taken' }` | Another caller holds the need |
| `{ bound: false, reason: 'offer-gone' }` | The offer was already resolved, cancelled or out of the caller's reach. The hold on the need is given back |

Two brokers that reach for the same need or the same offer produce one match. The provider's workflow wakes with `needId` and resolves the need when the work is done. A provider that never finishes lets the hold lapse after `holdMinutes`, and the need returns to its queue for the next pass.

Over HTTP: `POST /api/escalations/bind` with `{ need, offer, assignee }`.

## Status

The holder reports each broker to `lt_brokers`: holder, state (`running`, `waiting`, `backing-off`), roles, the fleet it governs (`governs`), last pass, last good pass, last error, failed passes in a row, and the last counts. Each report publishes `system.broker.<name>.updated`.

```typescript
const { data } = await lt.brokers.list();   // { brokers: BrokerStatus[] }
```

Over HTTP: `GET /api/brokers`, for administrators and the `engineer` role.

## On the dashboard

A deployment that declares brokers gains a **Brokers** entry for the ops and builder tiers. The page lists each broker with its state, the fleet it governs, the queues it works as links, its last pass, its last good pass, the last counts and its condition, with a summary of how many are backing off and which container holds the lock. It refreshes on broker events.

## Writing a pass

- **Read a bounded page.** Take a page from each queue and return `again: true` when the page was full.
- **Let the guarded writes decide.** Every write `claim` and `bind` make settles its contest in one statement. A pass reads, proposes and accepts the answer.
- **Keep policy in the pass.** Which printer suits which order is the site's rule, written in `run`. The queues carry the facts as metadata facets.
- **Honor `signal`.** Check it between writes so a pass ends promptly at its timeout and at shutdown.
- **Count what happened.** Return `counts` so the Brokers page shows what the last pass did.
