import { describe, it, expect } from 'vitest';

import { HANDLED_KIND, handlerOutcome, runHandler, type MachineHandler } from '../../../services/machines/gateway/handlers';

const input = { kind: HANDLED_KIND.REQUEST, siteId: 'site-1', lineId: 'line-1', machineId: 'press-01', ref: 'msg-1', op: 'ack', event: {} };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('handlerOutcome', () => {
  it('a request is answered with args, and op when given', () => {
    expect(handlerOutcome(HANDLED_KIND.REQUEST, { answer: { args: { a: 1 }, op: 'reject' } })).toEqual({ answer: { args: { a: 1 }, op: 'reject' } });
    expect(handlerOutcome(HANDLED_KIND.REQUEST, { answer: {} })).toEqual({ answer: { args: {} } });
  });

  it('a notice is recorded', () => {
    expect(handlerOutcome(HANDLED_KIND.NOTICE, { recorded: true })).toEqual({ recorded: true });
  });

  it('park keeps its reason, or names one', () => {
    expect(handlerOutcome(HANDLED_KIND.REQUEST, { park: true, reason: 'not yet' })).toEqual({ park: true, reason: 'not yet' });
    expect(handlerOutcome(HANDLED_KIND.NOTICE, { park: true })).toMatchObject({ park: true });
  });

  it('anything a kind does not allow parks', () => {
    expect(handlerOutcome(HANDLED_KIND.REQUEST, { recorded: true })).toMatchObject({ park: true });
    expect(handlerOutcome(HANDLED_KIND.NOTICE, { answer: { args: {} } })).toMatchObject({ park: true });
    expect(handlerOutcome(HANDLED_KIND.REQUEST, { answer: { args: [] } })).toMatchObject({ park: true });
    expect(handlerOutcome(HANDLED_KIND.REQUEST, { answer: { op: 7 } })).toMatchObject({ park: true });
    expect(handlerOutcome(HANDLED_KIND.REQUEST, undefined)).toMatchObject({ park: true });
  });
});

describe('runHandler', () => {
  it('returns what the handler answered, with the input it was given', async () => {
    let given: unknown;
    const handler: MachineHandler = (i) => {
      given = i;
      return { answer: { args: { ok: true } } };
    };
    expect(await runHandler(handler, input, 100)).toEqual({ answer: { args: { ok: true } } });
    expect(given).toMatchObject({ ...input, signal: expect.any(AbortSignal) });
  });

  it('a throw, sync or async, parks with its message', async () => {
    expect(await runHandler(() => { throw new Error('boom'); }, input, 100)).toEqual({ park: true, reason: 'the handler threw: boom' });
    expect(await runHandler(async () => { throw new Error('later'); }, input, 100)).toEqual({ park: true, reason: 'the handler threw: later' });
  });

  it('past its time the signal is aborted and the message parks', async () => {
    let signal: AbortSignal | undefined;
    const outcome = await runHandler(async (i) => {
      signal = i.signal;
      await sleep(80);
      return { answer: { args: {} } };
    }, input, 20);
    expect(outcome).toEqual({ park: true, reason: 'the handler ran past 20 ms' });
    expect(signal?.aborted).toBe(true);
  });

  it('a handler within its time leaves the signal alone', async () => {
    let signal: AbortSignal | undefined;
    await runHandler((i) => {
      signal = i.signal;
      return { recorded: true };
    }, { ...input, kind: HANDLED_KIND.NOTICE }, 50);
    await sleep(70);
    expect(signal?.aborted).toBe(false);
  });
});
