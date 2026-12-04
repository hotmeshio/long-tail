import { describe, expect, it } from 'vitest';

import { conditionHolds, readsTime, type UntilContext } from '../../../services/machines/gateway/watch/until';
import { emptyView } from '../../../services/machines/gateway/watch/machine-view';
import type { WatchEvent } from '../../../services/machines/gateway/watch/events';

const ev = (kind: string, body: Record<string, any> = {}): WatchEvent => ({ kind, id: 'x', at: 't', machineId: 'm', body: { kind, ...body } });
const ctx = (over: Partial<UntilContext> = {}): UntilContext => ({ view: emptyView(), aggregate: {}, ageMs: 0, ...over });

describe('conditionHolds', () => {
  it('on: an event of a named kind, with its when', () => {
    expect(conditionHolds({ on: ['finished', 'withdrawn'] }, ctx({ event: ev('withdrawn') }))).toBe('on:withdrawn');
    expect(conditionHolds({ on: 'finished', when: { result: 'ok' } }, ctx({ event: ev('finished', { result: 'reject' }) }))).toBeNull();
    expect(conditionHolds({ on: 'finished' }, ctx())).toBeNull();
  });

  it('is: the machine’s state now', () => {
    const view = { ...emptyView(), alarms: new Set(['A-1']), online: false, ready: true, lastEvent: 'finished' };
    expect(conditionHolds({ is: { alarm: 'raised' } }, ctx({ view }))).toBe('is:alarm=raised');
    expect(conditionHolds({ is: { presence: 'offline', ready: true } }, ctx({ view }))).toBe('is:presence=offline,ready=true');
    expect(conditionHolds({ is: { lastEvent: ['finished', 'withdrawn'] } }, ctx({ view }))).toBe('is:lastEvent=finished|withdrawn');
    expect(conditionHolds({ is: { alarm: 'none' } }, ctx({ view }))).toBeNull();
    expect(conditionHolds({ is: { presence: 'online' } }, ctx())).toBeNull();
  });

  it('aggregate: every comparison it names', () => {
    expect(conditionHolds({ aggregate: 'pct', gte: 50, lt: 90 }, ctx({ aggregate: { pct: 63 } }))).toBe('aggregate:pct>=50,pct<90');
    expect(conditionHolds({ aggregate: 'pct', gt: 90 }, ctx({ aggregate: { pct: 63 } }))).toBeNull();
    expect(conditionHolds({ aggregate: 'pct', gt: 1 }, ctx())).toBeNull();
    expect(conditionHolds({ aggregate: 'last', eq: 'ok' }, ctx({ aggregate: { last: 'ok' } }))).toBe('aggregate:last=ok');
  });

  it('after: once the watch is that old', () => {
    expect(conditionHolds({ after: '6h' }, ctx({ ageMs: 21_600_000 }))).toBe('after:6h');
    expect(conditionHolds({ after: '6h' }, ctx({ ageMs: 21_599_999 }))).toBeNull();
  });

  it('any: the first that holds; all: every one, joined', () => {
    const c = ctx({ event: ev('finished'), aggregate: { n: 2 } });
    expect(conditionHolds({ any: [{ on: 'withdrawn' }, { aggregate: 'n', gte: 2 }, { on: 'finished' }] }, c)).toBe('aggregate:n>=2');
    expect(conditionHolds({ all: [{ on: 'finished' }, { aggregate: 'n', eq: 2 }] }, c)).toBe('on:finished&aggregate:n=2');
    expect(conditionHolds({ all: [{ on: 'finished' }, { aggregate: 'n', eq: 3 }] }, c)).toBeNull();
  });

  it('knows which conditions wait on time', () => {
    expect(readsTime({ any: [{ on: 'finished' }, { all: [{ after: '1h' }] }] })).toBe(true);
    expect(readsTime({ on: 'finished' })).toBe(false);
    expect(readsTime(undefined)).toBe(false);
  });
});
