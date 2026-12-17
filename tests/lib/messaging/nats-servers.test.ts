import { describe, expect, it } from 'vitest';

import { natsServers } from '../../../lib/messaging/nats/servers';

describe('natsServers', () => {
  it('reads one URL per cluster node from a comma-separated list', () => {
    expect(natsServers('nats://node-a:4222, nats://node-b:4222,nats://node-c:4222')).toEqual(['nats://node-a:4222', 'nats://node-b:4222', 'nats://node-c:4222']);
  });

  it('keeps a single URL as one server and skips empty entries', () => {
    expect(natsServers('nats://n:4222')).toEqual(['nats://n:4222']);
    expect(natsServers('nats://n:4222,')).toEqual(['nats://n:4222']);
  });
});
