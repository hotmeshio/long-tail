import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const db = vi.hoisted(() => ({ query: vi.fn(async (_sql: string, _values: unknown[]) => ({ rows: [] })) }));
vi.mock('../../../lib/db', () => ({ getPool: () => db }));

import { loggerRegistry } from '../../../lib/logger';
import { BROKER_LOG } from '../../../services/broker/constants';
import {
  clearBrokerSignals, parseSignal, sendBrokerSignal, sendBrokerSignalNow, signalPayload,
} from '../../../services/broker/signal';

const sent = () => db.query.mock.calls.map(([, values]) => values[1]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  db.query.mockReset().mockResolvedValue({ rows: [] });
});

afterEach(() => {
  clearBrokerSignals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('signal payloads', () => {
  it('names the kind and the broker, and reads a name that holds a colon', () => {
    expect(signalPayload('wake', 'feed')).toBe('wake:feed');
    expect(parseSignal('reset:vendor:eu')).toEqual({ kind: 'reset', name: 'vendor:eu' });
    expect(parseSignal('nothing')).toBeNull();
  });
});

describe('sendBrokerSignalNow', () => {
  it('sends every call on the broker channel', async () => {
    await sendBrokerSignalNow('reset', 'feed');
    await sendBrokerSignalNow('reset', 'feed');
    expect(db.query).toHaveBeenCalledWith(expect.any(String), ['lt_broker_signal', 'reset:feed']);
    expect(sent()).toEqual(['reset:feed', 'reset:feed']);
  });

  it('throws when the send fails', async () => {
    db.query.mockRejectedValueOnce(new Error('connection refused'));
    await expect(sendBrokerSignalNow('reset', 'feed')).rejects.toThrow('connection refused');
  });
});

describe('sendBrokerSignal', () => {
  it('sends the first of a burst at once and folds the rest into one trailing send', async () => {
    for (let i = 0; i < 10; i++) await sendBrokerSignal('wake', 'feed', 250);
    expect(sent()).toEqual(['wake:feed']);
    await vi.advanceTimersByTimeAsync(250);
    expect(sent()).toEqual(['wake:feed', 'wake:feed']);
  });

  it('keeps one gap per broker', async () => {
    await sendBrokerSignal('wake', 'a', 250);
    await sendBrokerSignal('wake', 'b', 250);
    expect(sent()).toEqual(['wake:a', 'wake:b']);
  });

  it('throws when the first send fails and logs a trailing failure', async () => {
    const warn = vi.spyOn(loggerRegistry, 'warn').mockImplementation(() => undefined);
    db.query.mockRejectedValueOnce(new Error('down'));
    await expect(sendBrokerSignal('wake', 'feed', 250)).rejects.toThrow('down');
    db.query.mockRejectedValueOnce(new Error('still down'));
    await sendBrokerSignal('wake', 'feed', 250);
    await vi.advanceTimersByTimeAsync(250);
    expect(warn).toHaveBeenCalledWith(BROKER_LOG.SIGNAL_SEND_FAILED, { broker: 'feed', kind: 'wake', error: 'still down' });
  });

  it('drops a trailing send when cleared', async () => {
    await sendBrokerSignal('wake', 'feed', 250);
    await sendBrokerSignal('wake', 'feed', 250);
    clearBrokerSignals();
    await vi.advanceTimersByTimeAsync(500);
    expect(sent()).toEqual(['wake:feed']);
  });
});
