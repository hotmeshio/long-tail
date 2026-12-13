import { describe, it, expect, afterEach } from 'vitest';

import { ROW_TYPE, handledAnswerCommandId } from '../../../services/machines/contracts';
import { GATEWAY_LOG } from '../../../services/machines/gateway/log';
import type { MachineHandler, MachineMessageInput } from '../../../services/machines/gateway/handlers';
import { RecordingLog } from '../../../services/machines/testing/recording-log';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { sleep, until } from '../../helpers/machine-line-fixtures';
import { startRig, type LineRig } from '../../helpers/machine-line-gateway-harness';
import { ACK_OP, reportReceived, requestCodec, watchReceipts, type RequestCodecOptions } from '../../helpers/machine-request-codec';

let rig: LineRig;
afterEach(async () => rig?.stop());

const HANDLER = 'material';
const REMOVED = 'material-removed';

const start = (handler: MachineHandler, codec: RequestCodecOptions = { answer: { handle: HANDLER } }, log?: RecordingLog, handlerTimeoutMs?: number) =>
  startRig({}, { receiptDelayMs: 5, ...(handlerTimeoutMs ? { handlerTimeoutMs } : {}) }, DEMO_FLEET, {
    codec: requestCodec(codec), handlers: { [HANDLER]: handler }, ...(log ? { log } : {}),
  });
const of = (type: string) => rig.lt.ofType(type);
const acks = () => rig.recorder.commands('press-01', ACK_OP);

describe('machine requests handled in place', () => {
  it('an answer is sent once as the request\'s op, naming the message, and no row is parked', async () => {
    const seen: MachineMessageInput[] = [];
    rig = await start((input) => {
      seen.push(input);
      return { answer: { args: { accepted: true } } };
    });
    const confirmed = watchReceipts(rig);
    const id = reportReceived(rig);
    await until(() => confirmed.includes(id), 2_000);
    expect(acks()).toEqual([expect.objectContaining({ cmdId: handledAnswerCommandId('press-01', id), args: { accepted: true }, respondingTo: id })]);
    expect(of(ROW_TYPE.MACHINE_REQUEST)).toEqual([]);
    expect(seen[0]).toMatchObject({ kind: 'request', siteId: DEMO_FLEET.siteId, lineId: DEMO_FLEET.lineId, machineId: 'press-01', ref: id, op: ACK_OP });
    expect(seen[0].event).toMatchObject({ message_name: 'material-received', tag: 'EPC-1' });
  });

  it('the receipt goes out only after the handler has answered', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    rig = await start(async () => {
      await held;
      return { answer: { args: {} } };
    });
    const confirmed = watchReceipts(rig);
    const id = reportReceived(rig);
    await sleep(60);
    expect(confirmed).toEqual([]);
    release();
    await until(() => confirmed.includes(id), 2_000);
    expect(acks()).toHaveLength(1);
  });

  it('a message delivered again is answered under the same command id', async () => {
    let runs = 0;
    rig = await start(() => {
      runs++;
      return { answer: { args: {} } };
    });
    const id = reportReceived(rig);
    await until(() => acks().length === 1, 2_000);
    reportReceived(rig, 'press-01', id);
    await until(() => acks().length === 2, 2_000);
    expect(runs).toBe(2);
    expect(new Set(acks().map((c) => c.cmdId))).toEqual(new Set([handledAnswerCommandId('press-01', id)]));
    expect(of(ROW_TYPE.MACHINE_REQUEST)).toEqual([]);
  });

  it('a handler that parks leaves today\'s row', async () => {
    const log = new RecordingLog();
    rig = await start(() => ({ park: true, reason: 'no lot yet' }), undefined, log);
    const id = reportReceived(rig);
    const row = await until(() => of(ROW_TYPE.MACHINE_REQUEST)[0], 2_000);
    expect(row.metadata).toMatchObject({ machineId: 'press-01', op: ACK_OP, ref: id });
    expect(acks()).toEqual([]);
    expect(log.of(GATEWAY_LOG.HANDLER_PARKED)).toEqual([expect.objectContaining({ handler: HANDLER, ref: id, reason: 'no lot yet' })]);
  });

  it('a handler that throws leaves today\'s row', async () => {
    rig = await start(() => {
      throw new Error('lookup failed');
    });
    reportReceived(rig);
    await until(() => of(ROW_TYPE.MACHINE_REQUEST)[0], 2_000);
    expect(acks()).toEqual([]);
  });

  it('a handler past its time parks the row, and its late answer is never sent', async () => {
    let aborted = false;
    rig = await start(async ({ signal }) => {
      signal.addEventListener('abort', () => { aborted = true; });
      await sleep(120);
      return { answer: { args: { late: true } } };
    }, undefined, undefined, 30);
    reportReceived(rig);
    await until(() => of(ROW_TYPE.MACHINE_REQUEST)[0], 2_000);
    await sleep(200);
    expect(aborted).toBe(true);
    expect(acks()).toEqual([]);
    expect(of(ROW_TYPE.MACHINE_REQUEST)).toHaveLength(1);
  });

  it('an answer as an op the line does not allow parks the row', async () => {
    rig = await start(() => ({ answer: { args: {}, op: 'launch' } }));
    reportReceived(rig);
    await until(() => of(ROW_TYPE.MACHINE_REQUEST)[0], 2_000);
    expect(rig.recorder.commands('press-01')).toEqual([]);
  });

  it('an answer the codec cannot send parks the row', async () => {
    rig = await start(() => ({ answer: { args: {} } }), { answer: { handle: HANDLER }, encodes: false });
    reportReceived(rig);
    await until(() => of(ROW_TYPE.MACHINE_REQUEST)[0], 2_000);
    expect(acks()).toEqual([]);
  });

  it('a handler name nobody registered parks every message, and is logged once', async () => {
    const log = new RecordingLog();
    rig = await start(() => ({ answer: { args: {} } }), { answer: { handle: 'unknown' } }, log);
    reportReceived(rig);
    reportReceived(rig);
    await until(() => of(ROW_TYPE.MACHINE_REQUEST).length === 2, 2_000);
    expect(log.of(GATEWAY_LOG.HANDLER_UNKNOWN)).toEqual([expect.objectContaining({ handler: 'unknown' })]);
    expect(acks()).toEqual([]);
  });

  it('a request that names no handler parks as it always has', async () => {
    let runs = 0;
    rig = await start(() => {
      runs++;
      return { answer: { args: {} } };
    }, {});
    reportReceived(rig);
    await until(() => of(ROW_TYPE.MACHINE_REQUEST)[0], 2_000);
    expect(runs).toBe(0);
  });
});

describe('machine notices handled in place', () => {
  const notice = { notice: { kind: REMOVED, handle: HANDLER } };

  it('a recorded notice leaves no row, sends nothing, and is confirmed', async () => {
    const seen: MachineMessageInput[] = [];
    rig = await start((input) => {
      seen.push(input);
      return { recorded: true };
    }, notice);
    const confirmed = watchReceipts(rig);
    const id = reportReceived(rig);
    await until(() => confirmed.includes(id), 2_000);
    expect(of(ROW_TYPE.MACHINE_NOTICE)).toEqual([]);
    expect(rig.recorder.commands('press-01')).toEqual([]);
    expect(seen[0]).toMatchObject({ kind: 'notice', ref: id, noticeKind: REMOVED });
    expect(seen[0].op).toBeUndefined();
  });

  it('a notice answered instead of recorded parks its row', async () => {
    rig = await start(() => ({ answer: { args: {} } }), notice);
    reportReceived(rig);
    await until(() => of(ROW_TYPE.MACHINE_NOTICE)[0], 2_000);
    expect(rig.recorder.commands('press-01')).toEqual([]);
  });
});
