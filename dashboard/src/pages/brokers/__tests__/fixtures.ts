import type { BrokerStatus } from '../../../api/brokers';

export function broker(name: string, overrides: Partial<BrokerStatus> = {}): BrokerStatus {
  return {
    name,
    holder: 'app-1',
    state: 'waiting',
    roles: ['print-demand'],
    last_pass_at: '2026-12-05T10:00:00.000Z',
    last_ok_at: '2026-12-05T10:00:00.000Z',
    last_error: null,
    consecutive_failures: 0,
    counts: {},
    updated_at: '2026-12-05T10:00:00.000Z',
    ...overrides,
  };
}
