import { describe, expect, it } from 'vitest';

import { reduceAggregates } from '../../../services/machines/gateway/watch/reducers';
import type { WatchEvent } from '../../../services/machines/gateway/watch/events';

const ev = (kind: string, body: Record<string, any> = {}): WatchEvent => ({ kind, id: Math.random().toString(), at: 't', machineId: 'm', body: { kind, ...body } });

function fold(specs: Record<string, any>, events: WatchEvent[], named = {}) {
  return events.reduce((agg, e) => reduceAggregates(specs, agg, e, named).aggregate, {} as Record<string, unknown>);
}

describe('reduceAggregates', () => {
  it('folds each built-in', () => {
    const specs = {
      latest: { from: 'progress.percent', reduce: 'latest' }, first: { from: 'progress.percent', reduce: 'first' },
      max: { from: 'progress.percent', reduce: 'max' }, min: { from: 'progress.percent', reduce: 'min' },
      count: { from: 'progress', reduce: 'count' }, sum: { from: 'progress.percent', reduce: 'sum' },
    };
    expect(fold(specs, [ev('progress', { percent: 20 }), ev('progress', { percent: 60 }), ev('progress', { percent: 40 })]))
      .toEqual({ latest: 40, first: 20, max: 60, min: 20, count: 3, sum: 120 });
  });

  it('reads only its kind, and only events its when matches', () => {
    const specs = { stops: { from: 'alarm', reduce: 'count', when: { level: ['stop', 'critical'] } } };
    expect(fold(specs, [ev('alarm', { level: 'warning' }), ev('alarm', { level: 'stop' }), ev('progress'), ev('alarm', { level: 'critical' })])).toEqual({ stops: 2 });
  });

  it('skips a missing field, and a number reducer skips what is not a number', () => {
    expect(fold({ peak: { from: 'progress.detail.bedC', reduce: 'max' } }, [ev('progress', { detail: { bedC: 'hot' } }), ev('progress'), ev('progress', { detail: { bedC: 61 } })]))
      .toEqual({ peak: 61 });
  });

  it('says whether anything changed', () => {
    const specs = { pct: { from: 'progress.percent', reduce: 'latest' } };
    expect(reduceAggregates(specs, { pct: 40 }, ev('progress', { percent: 40 }), {}).changed).toBe(false);
    expect(reduceAggregates(specs, { pct: 40 }, ev('progress', { percent: 41 }), {}).changed).toBe(true);
  });

  it('on a seed, sets level reducers and counts nothing', () => {
    const specs = { pct: { from: 'progress.percent', reduce: 'latest' }, n: { from: 'progress', reduce: 'count' }, s: { from: 'progress.percent', reduce: 'sum' } };
    expect(reduceAggregates(specs, {}, ev('progress', { percent: 63 }), {}, true).aggregate).toEqual({ pct: 63 });
  });

  it('runs a named reducer with the value and the event, and keeps the value when it throws', () => {
    const named = {
      drift: (prev: unknown, value: unknown, event: Record<string, any>) => Math.max(Number(prev ?? 0), Math.abs(Number(value) - event.detail.target)),
      broken: () => { throw new Error('no'); },
    };
    const specs = { drift: { from: 'progress.detail.nozzleC', reduce: 'drift' }, broken: { from: 'progress', reduce: 'broken' } };
    expect(fold(specs, [ev('progress', { detail: { nozzleC: 216, target: 220 } }), ev('progress', { detail: { nozzleC: 229, target: 220 } })], named))
      .toEqual({ drift: 9 });
  });
});
