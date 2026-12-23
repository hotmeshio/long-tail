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

`run` is one pass, and `pair` is the site's policy: which need goes to which offer. A pass reads escalations, writes escalations and returns. Everything a pass needs to know lives in the queues, so a pass can stop at any point and the next one picks up from what the queues say. A broker that reads a source outside Long Tail keeps one more fact, its position, described in [A broker over an outside source](#a-broker-over-an-outside-source).

| Field | Default | What it sets |
|---|---|---|
| `name` | required | Unique. Names the bot, the status row and the log lines |
| `run` | required | One pass. Receives `{ name, lt, signal, logger, wokenBy, position, savePosition }` |
| `roles` | `[]` | Queues the broker works. Its bot holds them with read and write over every escalation, and events on them wake the loop |
| `every` | `'30s'` | Longest wait between passes when nothing wakes the loop |
| `minGap` | `'1s'` | Shortest time between the starts of two passes. Wakes that land inside it fold into the one pass that starts when it ends |
| `timeout` | `'30s'` | Longest one pass may run. `signal` aborts when it passes |
| `backoff` | `{ min: '1s', max: '1m' }` | Wait after a failed pass. Doubles from `min` to `max` and resets on the first good pass |
| `rest` | unset | Longest wait while passes return `idle: true`. The wait doubles from `every` up to `rest`, and returns to `every` after a pass that finds work, a wake or a failed pass |
| `wakeRoles` | `[]` | Roles whose holders may wake the broker. Administrators and role managers always may |
| `executeAs` | `broker-<name>` | External id of the bot the broker acts as, created at startup. A fleet's governor defaults to the fleet's account |

A broker that serves one fleet can be declared on the fleet instead, as one of its `governors` ([Governors](machines.md#governors)). It is the same object and runs the same way.

A pass returns `{ again, counts, idle, position }`, all optional. `again: true` asks for another pass after `minGap`, for a pass that found more work than it took. `counts` are free-form counters shown on the dashboard. `idle: true` says the pass found nothing, so a broker with `rest` waits longer. `position` is saved after the pass, as `savePosition` would save it.

## One container runs the brokers

Every container that declares brokers competes for one Postgres session lock. The holder runs every broker; the others stand by and take over within seconds when the holder stops. A read-only container declares brokers for the dashboard and runs none.

A pass starts for one of six reasons, passed as `wokenBy` and shown on the status:

| `wokenBy` | When |
|---|---|
| `start` | The container took the lock |
| `event` | An escalation changed in one of the broker's roles on this container |
| `interval` | `every` passed with nothing else waking the loop |
| `again` | The last pass returned `again: true` |
| `retry` | The last pass failed and the backoff wait ended |
| `wake` | A caller on any container asked for a pass ([Wake a broker](#wake-a-broker)) |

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

The holder reports each broker to `lt_brokers`: holder, state (`running`, `waiting`, `backing-off`), roles, the fleet it governs (`governs`), last pass and why it ran (`last_woken_by`), last good pass, last error, failed passes in a row, the last counts, and the saved position with when it was saved (`position`, `position_at`). Each report publishes `system.broker.<name>.updated`.

```typescript
const { data } = await lt.brokers.list();   // { brokers: BrokerStatus[] }
```

Over HTTP: `GET /api/brokers`, for administrators and the `engineer` role.

## On the dashboard

A deployment that declares brokers gains a **Brokers** entry for the ops and builder tiers. The page lists each broker with its state, the fleet it governs, the queues it works as links, its last pass and why it ran, its last good pass, its position, the last counts and its condition, with a summary of how many are backing off and which container holds the lock. It refreshes on broker events.

## Writing a pass

- **Read a bounded page.** Take a page from each queue and return `again: true` when the page was full.
- **Let the guarded writes decide.** Every write `claim` and `bind` make settles its contest in one statement. A pass reads, proposes and accepts the answer.
- **Keep policy in the pass.** Which printer suits which order is the site's rule, written in `run`. The queues carry the facts as metadata facets.
- **Honor `signal`.** Check it between writes so a pass ends promptly at its timeout and at shutdown.
- **Count what happened.** Return `counts` so the Brokers page shows what the last pass did.

## A broker over an outside source

Some loops read a source outside Long Tail and turn what they find into work: a feed of events behind an API cursor, a mailbox, a vendor queue. Such a loop runs in exactly one place for as long as the site is up, reads again soon when told something arrived, and rests when nothing has. That is a broker. A long-poll or a singleton loop belongs in a broker: a durable workflow would write every idle read into its history and carry guarantees the loop has no use for.

```typescript
import { start, type LTBrokerConfig } from '@hotmeshio/long-tail';

const vendorFeed: LTBrokerConfig<{ cursor: string }> = {
  name: 'vendor-feed',
  every: '30s',
  rest: '15m',
  wakeRoles: ['vendor-intake'],
  run: async ({ lt, signal, position }) => {
    const page = await vendor.events({ after: position?.cursor, limit: 100, signal });
    for (const event of page.events) {
      if (signal.aborted) break;
      await lt.escalations.create(intakeFor(event));   // idempotent on event.id
    }
    return {
      counts: { read: page.events.length },
      idle: page.events.length === 0,
      again: page.hasMore,
      position: page.events.length ? { cursor: page.nextCursor } : undefined,
    };
  },
};

await start({ brokers: [vendorFeed] });
```

`LTBrokerConfig<P>` types the position; a broker declared without it sees `unknown`.

### The position

`position` is a small JSON value the broker keeps between passes: a cursor, an offset, a last-seen id. A pass reads it as `ctx.position` (null until one is saved) and saves it by returning `position` or by calling `ctx.savePosition(value)` mid-pass as a checkpoint. It outlives every holder handoff and every restart.

- **Fenced to the holder.** A container claims a new term for each broker when it takes the lock, and a save lands only under that term. A container that has lost the lock cannot overwrite the position; its save fails and it stands down.
- **At least once.** A pass that ends before it saves leaves the position where it was, and the next pass reads that stretch again. Create escalations idempotently on the source's own id.
- **A returned position that fails to save fails the pass.** The broker backs off and retries from the last saved position.
- **A cursor, never a secret.** The position is shown as stored on `GET /api/brokers` and on the Brokers page. Keep credentials, tokens and personal identifiers out of it. It is capped at 8 KiB.

Set a position from outside with `lt.brokers.setPosition({ name, position })` or `PUT /api/brokers/:name/position` with `{ position }`, for administrators and the `engineer` role. `position: null` clears it. The call saves the position, then signals the holder at once. When the signal cannot be sent, the call fails with 500 although the position is saved; set it again.

A reset is a leadership handoff. The holder lets the lock go, which aborts the pass in flight of every broker it runs, not only the one reset, and contends again after a pause of a few seconds. Any container may take the lock next, a standby included, and the next holder starts from the new position. A save that finds its term moved on hands the lock over the same way.

### Wake a broker

```typescript
await lt.brokers.wake({ name: 'vendor-feed' });   // { status: 202, data: { name, asked: true } }
```

Over HTTP: `POST /api/brokers/:name/wake`. Any container that declares the broker can take the call; the ask reaches the container holding the lock through Postgres, and folds into the next pass under `minGap` like an event. A burst of calls sends one signal per broker every 250 ms. Administrators, role managers and holders of a role in `wakeRoles` may wake a broker.

A wake that no holder hears is not kept: the broker reads at its next interval, or after up to `rest` when it is resting. That happens while no container holds the lock, and during a rolling deploy while the holder runs a version that does not listen for wakes; the call still answers 202.

Call it from the route that receives a source's webhook, so the broker reads as soon as something arrives and the interval stays a backstop.

### Rest

With `rest` set, each pass that returns `idle: true` doubles the wait, from `every` up to `rest`. A pass that finds work, a wake, an event in the broker's roles and a failed pass each bring the wait back to `every`. A quiet source is read rarely, and a busy one at `every`.

### One pass on demand, for tests

```typescript
const { data } = await lt.brokers.runPass({ name: 'vendor-feed' });
// { name, wokenBy: 'wake', ok, counts, again, idle, position, error }
```

`runPass` runs in process on the container holding the lock and resolves with the result of the first pass that starts after the call. A test feeds the source, calls `runPass` until `idle` is true, and has drained it. `waitMs` bounds the whole call; it defaults to `minGap + backoff.max + 2 × timeout`. The result is 409 on a container that does not hold the lock and 504 when the pass does not finish in time.

### How far it scales

Every broker runs on the one container that holds the lock, brokers are declared at start, and a position holds 8 KiB. That fits a handful of source loops, one broker per source family. A source that fans out to a cursor per mailbox or per tenant keeps those cursors in its own rows, one escalation or table row each, with the broker as the loop over them.

