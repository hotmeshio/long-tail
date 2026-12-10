import { describe, expect, it, vi } from 'vitest';

import { DISPOSITION } from '../../../lib/machines/transport/delivery';
import { MqttMachineBus } from '../../../lib/machines/transport/mqtt-bus';

function fakeSession() {
  return { subscribe: vi.fn(async () => undefined), unsubscribe: vi.fn(async () => undefined) };
}

describe('MqttMachineBus', () => {
  it('subscribes to each filter, and removes the retired ones a persistent session would keep', async () => {
    const bus = new MqttMachineBus({ url: 'mqtt://broker:1883' } as never, 'controller-1', ['a/+/events', 'a/+/telemetry'], 1_000, ['a/#']);
    const session = fakeSession();
    (bus as unknown as { session: unknown }).session = session;
    await bus.consume(async () => DISPOSITION.ACK);
    expect(session.subscribe.mock.calls.map(([filter]) => filter)).toEqual(['a/+/events', 'a/+/telemetry']);
    expect(session.unsubscribe.mock.calls).toEqual([['a/#']]);
  });

  it('keeps a retired filter that is still one of its own', async () => {
    const bus = new MqttMachineBus({ url: 'mqtt://broker:1883' } as never, 'controller-1', 'a/#', 1_000, ['a/#']);
    const session = fakeSession();
    (bus as unknown as { session: unknown }).session = session;
    await bus.consume(async () => DISPOSITION.ACK);
    expect(session.subscribe.mock.calls.map(([filter]) => filter)).toEqual(['a/#']);
    expect(session.unsubscribe).not.toHaveBeenCalled();
  });
});
