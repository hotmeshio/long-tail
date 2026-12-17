import { afterEach, describe, expect, it } from 'vitest';

import { identOf } from '../../../lib/machines/line';
import { CHANNEL, OP, REPLY_STATUS, buildEnvelope, machineTopic } from '../../../lib/machines/protocol';
import { WATCH_SEED, type WatchSpec } from '../../../services/machines/watch';
import { sleep, until } from '../../../services/machines/testing/wait';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { facetsFor } from '../../helpers/machine-line-gateway-harness';
import { ROOT } from '../../helpers/machine-line-fixtures';
import { PRESS, PRESS_ROLE, parkWatch, startWatchRig, type WatchRig } from '../../helpers/machine-watch-rig';

const ident = identOf(DEMO_FLEET, PRESS);
const JOB = facetsFor('U1', null, PRESS).jobId;
/** A print watch as a twin parks it: alarms and progress taken, ended by an arrival, a withdrawal or an alarm. */
const PRINT_WATCH: WatchSpec = {
  take: { alarm: {}, progress: {} }, until: { any: [{ on: ['arrived', 'withdrawn'] }, { on: 'alarm', when: { state: 'raised' } }] }, jobId: JOB,
};

let rig: WatchRig | undefined;
afterEach(async () => {
  await rig?.gateway.stop();
  rig = undefined;
});

/** The press played by hand: `reply` answers each command, or stays silent when it returns null. */
function pressAnswers(r: WatchRig, reply: (op: string) => { status: string; reason: string } | 'snapshot' | null): void {
  r.broker.connect('press-hand');
  r.broker.subscribe('press-hand', machineTopic(ROOT, ident, CHANNEL.CMD), (msg) => {
    const cmd = JSON.parse(msg.payload.toString()).body;
    const answer = reply(cmd.op);
    if (answer === 'snapshot') {
      r.broker.publish(machineTopic(ROOT, ident, CHANNEL.SNAPSHOT), JSON.stringify(buildEnvelope(ident, {
        bootId: 'boot-1', software: '1.0.0', mode: 'idle', enabled: true, recipe: null, alarms: [], cycles: 0, jobs: [],
      })), true);
    } else if (answer) {
      r.broker.publish(machineTopic(ROOT, ident, CHANNEL.REPLY), JSON.stringify(buildEnvelope(ident, { cmdId: cmd.cmdId, ...answer })));
    }
  });
}

async function watchThenHandoff(r: WatchRig, spec: WatchSpec = PRINT_WATCH) {
  const watch = parkWatch(r, spec);
  await until(() => watch.items.some((i) => i.itemKey === WATCH_SEED));
  const handoff = await r.lt.ended(r.lt.park(PRESS_ROLE, facetsFor('U1', null, PRESS)).id);
  return { watch, handoff };
}

describe('a dispatch that ends without the machine taking the job', () => {
  it('a refused job ends its watch as withdrawn, with the handoff\'s code and the machine\'s reason', async () => {
    rig = await startWatchRig({ settings: { replyTimeoutMs: 50, dispatchAttempts: 1 } });
    pressAnswers(rig, (op) => (op === OP.DISPATCH ? { status: REPLY_STATUS.REFUSED, reason: 'queue full' } : null));
    const { watch, handoff } = await watchThenHandoff(rig);
    expect(handoff.resolver_payload).toMatchObject({ errorCode: 'dispatch-refused' });
    const ended = await rig.lt.ended(watch.id);
    expect(ended.resolver_payload).toEqual({
      machineId: PRESS, matched: 'on:withdrawn', aggregate: {}, code: 'dispatch-refused', reason: `${PRESS} refused: queue full`,
    });
    expect(ended.items.map((i) => i.itemKey)).toEqual([WATCH_SEED]);
  });

  it('a silent machine that says it does not hold the job ends the watch as withdrawn, no-reply', async () => {
    rig = await startWatchRig({ settings: { replyTimeoutMs: 50, dispatchAttempts: 1 } });
    pressAnswers(rig, (op) => (op === OP.SNAPSHOT ? 'snapshot' : null));
    const { watch, handoff } = await watchThenHandoff(rig);
    expect(handoff.resolver_payload).toMatchObject({ errorCode: 'no-reply', detail: expect.stringContaining('does not hold the job') });
    const ended = await rig.lt.ended(watch.id);
    expect(ended.resolver_payload).toMatchObject({ matched: 'on:withdrawn', code: 'no-reply', reason: expect.stringContaining('does not hold the job') });
  });

  it('a silent machine whose state is unknown leaves the watch open, since it may still run the job', async () => {
    rig = await startWatchRig({ settings: { replyTimeoutMs: 30, dispatchAttempts: 1 } });
    const { watch, handoff } = await watchThenHandoff(rig);
    expect(handoff.resolver_payload).toMatchObject({ errorCode: 'no-reply', detail: expect.stringContaining('its state is unknown') });
    await rig.gateway.idle();
    await sleep(50);
    expect(rig.lt.rows.get(watch.id)!.status).toBe('pending');
  });

  it('a watch bound to another job, or to none, is left open', async () => {
    rig = await startWatchRig({ settings: { replyTimeoutMs: 50, dispatchAttempts: 1 } });
    pressAnswers(rig, (op) => (op === OP.DISPATCH ? { status: REPLY_STATUS.REFUSED, reason: 'queue full' } : null));
    const other = parkWatch(rig, { ...PRINT_WATCH, jobId: 'J-other' });
    const unbound = parkWatch(rig, { until: { on: 'withdrawn' } });
    const { watch } = await watchThenHandoff(rig);
    await rig.lt.ended(watch.id);
    await rig.gateway.idle();
    expect([other, unbound].map((w) => rig!.lt.rows.get(w.id)!.status)).toEqual(['pending', 'pending']);
  });

  it('a watch that takes withdrawals keeps the gateway\'s as an item', async () => {
    rig = await startWatchRig({ settings: { replyTimeoutMs: 50, dispatchAttempts: 1 } });
    pressAnswers(rig, (op) => (op === OP.DISPATCH ? { status: REPLY_STATUS.REFUSED, reason: 'queue full' } : null));
    const { watch } = await watchThenHandoff(rig, { take: { withdrawn: { keep: ['jobId', 'by', 'code'] } }, until: { on: 'withdrawn' }, jobId: JOB });
    const ended = await rig.lt.ended(watch.id);
    expect(ended.items[1].payload).toEqual({ jobId: JOB, by: 'gateway', code: 'dispatch-refused', kind: 'withdrawn' });
  });
});
