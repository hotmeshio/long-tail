import { describe, it, expect, afterEach } from 'vitest';

import { CHANNEL, DISPATCH_ON, JOB_EVENT, TRANSFER_FAILURE, buildEnvelope, genericCodec, machineTopic } from '../../../lib/machines/protocol';
import { identOf, operatorRole } from '../../../lib/machines/line';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { HANDOFF_ERROR, ROW_TYPE } from '../../../services/machines/contracts';
import { GATEWAY_LOG } from '../../../services/machines/gateway/log';
import { RecordingLog } from '../../../services/machines/testing/recording-log';
import { ROOT, sleep, until } from '../../helpers/machine-line-fixtures';
import { startRig, type LineRig } from '../../helpers/machine-line-gateway-harness';

let rig: LineRig;
afterEach(async () => rig?.stop());

const onArrival = { codec: genericCodec({ root: ROOT, dispatchOn: DISPATCH_ON.ARRIVAL }) };
const strict = { codec: { ...genericCodec({ root: ROOT, dispatchOn: DISPATCH_ON.ARRIVAL }), strict: true } };

function scan(body: Record<string, unknown>): void {
  const ident = identOf(DEMO_FLEET, 'press-01');
  rig.broker.publish(machineTopic(ROOT, ident, CHANNEL.JOB), JSON.stringify(buildEnvelope(ident, { orderRef: 'ORD-1', recipe: null, ...body })));
}

const unmatchedRows = () => rig.lt.ofType(ROW_TYPE.HANDOFF_ERROR).filter((r) => r.metadata.errorCode === HANDOFF_ERROR.UNMATCHED_ARRIVAL);

describe('an arrival no handoff expects', () => {
  it('is shown to the operator role once every delivery has passed, with the raw arrival', async () => {
    rig = await startRig({ autoArriveAtEntry: false }, {}, DEMO_FLEET, onArrival);
    scan({ event: JOB_EVENT.TRANSFER_FAILED, reason: TRANSFER_FAILURE.UNREADABLE_ID });
    await until(() => unmatchedRows().length === 1);
    const [row] = unmatchedRows();
    expect(row).toMatchObject({ role: operatorRole(DEMO_FLEET), status: 'pending' });
    expect(row.metadata).toMatchObject({ machineId: 'press-01', carrierId: null, event: JOB_EVENT.TRANSFER_FAILED, siteId: 'site-1', lineId: 'line-1' });
    expect(row.metadata.arrival).toMatchObject({ reason: TRANSFER_FAILURE.UNREADABLE_ID });
  });

  it('is raised once per machine and carrier, and again once a person has resolved it', async () => {
    rig = await startRig({ autoArriveAtEntry: false }, {}, DEMO_FLEET, onArrival);
    scan({ event: JOB_EVENT.ARRIVED, carrierId: 'CR-9' });
    await until(() => unmatchedRows().length === 1);
    scan({ event: JOB_EVENT.ARRIVED, carrierId: 'CR-9' });
    await sleep(300);
    expect(unmatchedRows()).toHaveLength(1);
    expect(unmatchedRows()[0].metadata.carrierId).toBe('CR-9');
    rig.lt.personResolves(unmatchedRows()[0].id, { decision: 'rescan' });
    scan({ event: JOB_EVENT.ARRIVED, carrierId: 'CR-9' });
    await until(() => unmatchedRows().length === 2);
  });

  it('is not raised for a carrier an open handoff into the machine names', async () => {
    rig = await startRig({ autoArriveAtEntry: false }, {}, DEMO_FLEET, onArrival);
    const row = rig.park('U1', null, 'press-01');
    scan({ event: JOB_EVENT.ARRIVED, carrierId: 'CR-U1' });
    await rig.lt.ended(row.id);
    await sleep(200);
    expect(unmatchedRows()).toHaveLength(0);
  });
});

describe('an arrival that read no id at all', () => {
  const unreadable = { event: JOB_EVENT.TRANSFER_FAILED, failure: TRANSFER_FAILURE.UNREADABLE_ID, carrierId: null };

  it('goes to a person on its first delivery, under a strict codec too, with no violation held', async () => {
    const log = new RecordingLog();
    rig = await startRig({ autoArriveAtEntry: false }, {}, DEMO_FLEET, { ...strict, log });
    scan(unreadable);
    await until(() => unmatchedRows().length === 1);
    expect(unmatchedRows()[0].metadata).toMatchObject({ machineId: 'press-01', carrierId: null, unitId: null, event: JOB_EVENT.TRANSFER_FAILED });
    expect(rig.lt.ofType(ROW_TYPE.CONTRACT_VIOLATION)).toHaveLength(0);
    expect(log.of(GATEWAY_LOG.UNMATCHED)).toHaveLength(0);
    expect(log.of(GATEWAY_LOG.CONTRACT_VIOLATION)).toHaveLength(0);
  });

  it('is shown once per machine until a person resolves it', async () => {
    rig = await startRig({ autoArriveAtEntry: false }, {}, DEMO_FLEET, strict);
    scan(unreadable);
    scan(unreadable);
    await until(() => unmatchedRows().length === 1);
    await sleep(200);
    expect(unmatchedRows()).toHaveLength(1);
    rig.lt.personResolves(unmatchedRows()[0].id, { decision: 'rescan' });
    scan(unreadable);
    await until(() => unmatchedRows().length === 2);
  });
});

describe('a message no row claims after every delivery', () => {
  it('is logged with what it was and the row it waited for, and the wire says why on each delivery', async () => {
    const log = new RecordingLog();
    rig = await startRig({ autoArriveAtEntry: false }, {}, DEMO_FLEET, { log });
    scan({ event: JOB_EVENT.FINISHED, unitId: 'U9', jobId: 'U9-press-01', result: 'ok' });
    await until(() => log.of(GATEWAY_LOG.UNMATCHED).length, 5_000);
    expect(log.of(GATEWAY_LOG.UNMATCHED)[0]).toMatchObject({
      kind: 'job', event: JOB_EVENT.FINISHED, machineId: 'press-01', unitId: 'U9', jobId: 'U9-press-01',
      waitingFor: 'no open handoff out of press-01 carries U9',
    });
    const waits = rig.gateway.window.read({ machine: 'press-01' }).flatMap((e) => e.actions.map((a) => a.detail ?? ''));
    expect(waits.some((d) => d.endsWith(': no open handoff out of press-01 carries U9'))).toBe(true);
  });
});

describe('a finish that hands nothing on', () => {
  it('is taken on its first delivery when the codec says finishes hand off to no machine', async () => {
    const log = new RecordingLog();
    const codec = { ...genericCodec({ root: ROOT }), finishedHandsOff: false };
    rig = await startRig({ autoArriveAtEntry: false }, {}, DEMO_FLEET, { log, codec });
    scan({ event: JOB_EVENT.FINISHED, unitId: 'U9', jobId: 'U9-press-01', result: 'ok' });
    await until(() => rig.gateway.window.read({ machine: 'press-01' }).length > 0);
    await sleep(1_500);
    const records = rig.gateway.window.read({ machine: 'press-01' }).filter((e) => e.summary?.includes('finished'));
    expect(records).toHaveLength(1);
    expect(records[0].actions.map((a) => a.verb)).toEqual(['ack']);
    expect(log.of(GATEWAY_LOG.UNMATCHED)).toEqual([]);
  });
});

