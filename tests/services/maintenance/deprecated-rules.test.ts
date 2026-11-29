import { describe, it, expect, vi, beforeEach } from 'vitest';

// Rules for streams, jobs and escalations still run; they note their deprecation once.
const mocks = vi.hoisted(() => ({
  cycle: null as null | (() => Promise<void>),
  warn: vi.fn(),
  prune: vi.fn(async () => ({ jobs: 0, streams: 0 })),
  pruneOAuthServer: vi.fn(async () => ({ refreshTokens: 0, codes: 0, grants: 0, clients: 0 })),
}));
vi.mock('@hotmeshio/hotmesh', () => ({
  Virtual: { cron: vi.fn(async ({ callback }: { callback: () => Promise<void> }) => { mocks.cycle = callback; }) },
}));
vi.mock('../../../lib/db', () => ({ getConnection: () => ({}) }));
vi.mock('../../../lib/logger', () => ({ loggerRegistry: { warn: mocks.warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../../services/dba', () => ({ prune: mocks.prune }));
vi.mock('../../../services/escalation/client', () => ({ escalations: vi.fn() }));
vi.mock('../../../services/auth/oauth-server', () => ({ pruneOAuthServer: mocks.pruneOAuthServer }));

import { DEPRECATED_RULE_LOG, maintenanceRegistry } from '../../../services/maintenance';
import { resetDeprecationWarnings } from '../../../lib/deprecation';

async function runCycle(rules: any[]): Promise<void> {
  maintenanceRegistry.clear();
  maintenanceRegistry.register({ appId: 'durable', schedule: '1 day', rules });
  await maintenanceRegistry.connect();
  await mocks.cycle!();
  maintenanceRegistry.clear();
}

beforeEach(() => {
  mocks.warn.mockClear();
  mocks.prune.mockClear();
  resetDeprecationWarnings();
});

describe('deprecated maintenance rules', () => {
  it('still runs a streams rule and notes the deprecation once per process', async () => {
    const rule = { target: 'streams', action: 'delete', olderThan: '30 days' };
    await runCycle([rule]);
    await runCycle([rule]);
    expect(mocks.prune).toHaveBeenCalledTimes(2);
    const notes = mocks.warn.mock.calls.filter(([msg]) => msg === DEPRECATED_RULE_LOG);
    expect(notes).toHaveLength(1);
    expect(notes[0][1]).toMatchObject({ target: 'streams' });
  });

  it('leaves the oauth rule current', async () => {
    await runCycle([{ target: 'oauth', action: 'delete', olderThan: '7 days' }]);
    expect(mocks.pruneOAuthServer).toHaveBeenCalledWith('7 days');
    expect(mocks.warn.mock.calls.some(([msg]) => msg === DEPRECATED_RULE_LOG)).toBe(false);
  });
});
