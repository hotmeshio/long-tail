import { describe, it, expect } from 'vitest';

import { resolveBrokers } from '../../../services/broker/config';

const run = async () => undefined;

describe('resolveBrokers', () => {
  it('applies every default', () => {
    const [broker] = resolveBrokers([{ name: 'print', run }]);
    expect(broker).toMatchObject({
      name: 'print', roles: [], everyMs: 30_000, backoffMinMs: 1_000, backoffMaxMs: 60_000,
      timeoutMs: 30_000, minGapMs: 1_000, executeAs: 'broker-print',
    });
  });

  it('reads declared durations, roles and identity', () => {
    const [broker] = resolveBrokers([{
      name: 'print', run, roles: ['need', 'offer', 'need'], every: '5s', timeout: '2m', minGap: '250ms',
      backoff: { min: '2s', max: '10s' }, executeAs: 'floor-bot',
    }]);
    expect(broker).toMatchObject({
      roles: ['need', 'offer'], everyMs: 5_000, timeoutMs: 120_000, minGapMs: 250,
      backoffMinMs: 2_000, backoffMaxMs: 10_000, executeAs: 'floor-bot',
    });
  });

  it('throws on a missing name or run', () => {
    expect(() => resolveBrokers([{ name: ' ', run }])).toThrow('a broker needs a name');
    expect(() => resolveBrokers([{ name: 'print' } as any])).toThrow('broker "print": run must be a function');
  });

  it('throws on a malformed duration, naming the field', () => {
    expect(() => resolveBrokers([{ name: 'print', run, every: 'soon' }])).toThrow('broker "print": every must be a positive duration');
    expect(() => resolveBrokers([{ name: 'print', run, timeout: '0s' }])).toThrow('timeout');
  });

  it('throws when backoff.min is longer than backoff.max', () => {
    expect(() => resolveBrokers([{ name: 'print', run, backoff: { min: '2m', max: '1m' } }])).toThrow('backoff.min is longer than backoff.max');
  });

  it('runs a governor as its fleet\'s account unless it names another', () => {
    const governs = { siteId: 'site-1', fleetId: 'printer' };
    const [governor, named] = resolveBrokers([{ name: 'printing', run, governs }, { name: 'prioritizing', run, governs, executeAs: 'floor-bot' }]);
    expect(governor).toMatchObject({ executeAs: 'line-controller-site-1-printer', governs });
    expect(named).toMatchObject({ executeAs: 'floor-bot', governs });
    expect(resolveBrokers([{ name: 'print', run }])[0].governs).toBeNull();
  });

  it('names the fleet when a governor repeats a broker\'s name', () => {
    expect(() => resolveBrokers([{ name: 'printing', run }, { name: 'printing', run, governs: { siteId: 'site-1', fleetId: 'printer' } }]))
      .toThrow('broker "printing" is declared twice (again as a governor of site-1/printer)');
  });

  it('throws on malformed roles and a repeated name', () => {
    expect(() => resolveBrokers([{ name: 'print', run, roles: [''] }])).toThrow('roles must be a list of role names');
    expect(() => resolveBrokers([{ name: 'print', run }, { name: 'print', run }])).toThrow('broker "print" is declared twice');
  });

  it('reads rest and wakeRoles, and leaves both off by default', () => {
    const [plain] = resolveBrokers([{ name: 'print', run }]);
    expect(plain).toMatchObject({ restMs: null, wakeRoles: [] });
    const [feed] = resolveBrokers([{ name: 'feed', run, every: '30s', rest: '10m', wakeRoles: ['ops', 'ops'] }]);
    expect(feed).toMatchObject({ restMs: 600_000, wakeRoles: ['ops'] });
  });

  it('throws when rest is shorter than every or malformed, and on malformed wakeRoles', () => {
    expect(() => resolveBrokers([{ name: 'feed', run, every: '1m', rest: '30s' }])).toThrow('broker "feed": rest is shorter than every');
    expect(() => resolveBrokers([{ name: 'feed', run, rest: 'later' }])).toThrow('broker "feed": rest must be a positive duration');
    expect(() => resolveBrokers([{ name: 'feed', run, wakeRoles: 'ops' as any }])).toThrow('wakeRoles must be a list of role names');
  });
});
