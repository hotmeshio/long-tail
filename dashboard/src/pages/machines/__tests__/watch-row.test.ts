import { describe, it, expect } from 'vitest';
import { watchItemsOf, watchSpecOf, watchValuesOf } from '../watch-row';

const envelope = {
  watch: { until: { is: { alarm: 'raised' } } },
  accumulate_items: {
    seed: { at: '2026-12-12T10:00:00Z', payload: { kind: 'seed', online: true } },
    'progress:50': { at: '2026-12-12T10:05:00Z', payload: { aggregate: { percent: 50 } } },
    'alarm:A1': { at: '2026-12-12T10:02:00Z', payload: { code: 'A1' } },
  },
};

describe('watch row', () => {
  it('reads the spec and running values from the envelope, as a string or an object', () => {
    expect(watchSpecOf({ metadata: {}, envelope: JSON.stringify(envelope) })).toEqual(envelope.watch);
    expect(watchValuesOf({ metadata: {}, envelope })).toEqual({ percent: 50 });
  });

  it('falls back to metadata for rows parked before the envelope held them', () => {
    expect(watchSpecOf({ metadata: { watch: { after: '1d' } } })).toEqual({ after: '1d' });
    expect(watchValuesOf({ metadata: { aggregate: { stops: 2 } } })).toEqual({ stops: 2 });
    expect(watchValuesOf({ metadata: {} })).toBeUndefined();
  });

  it('lists the kept items newest first, and none when the envelope has none', () => {
    expect(watchItemsOf({ metadata: {}, envelope }).map((i) => i.key)).toEqual(['progress:50', 'alarm:A1', 'seed']);
    expect(watchItemsOf({ metadata: {}, envelope: 'not json' })).toEqual([]);
  });
});
