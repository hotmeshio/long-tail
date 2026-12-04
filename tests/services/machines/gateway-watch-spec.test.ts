import { describe, expect, it } from 'vitest';

import { specRefusal } from '../../../services/machines/gateway/watch/spec';

const none = new Set<string>();

describe('specRefusal', () => {
  it('passes the shape check through', () => {
    expect(specRefusal({ take: { printing: {} } }, {}, none)).toContain('take names printing');
  });

  it('refuses a field the kind does not carry, in a key, a keep or a when', () => {
    expect(specRefusal({ take: { started: { key: 'started:{slot}' } } }, {}, none)).toBe('take.started names slot, which started events do not carry');
    expect(specRefusal({ take: { alarm: { keep: ['percent'] } } }, {}, none)).toBe('take.alarm names percent, which alarm events do not carry');
    expect(specRefusal({ take: { alarm: { when: { zone: 'A', colour: 'red' } } } }, {}, none)).toBe('take.alarm.when names colour, which alarm events do not carry');
  });

  it('knows the fields the gateway adds', () => {
    expect(specRefusal({ take: { progress: { key: '{machineId}:{step}:{at}' }, alarm: { key: '{alarmId}:{state}' } } }, {}, none)).toBeNull();
    expect(specRefusal({ take: { started: { key: '{step}' } } }, {}, none)).toBe('take.started names step, which started events do not carry');
  });

  it('checks a default key too', () => {
    expect(specRefusal({ take: { presence: {}, stage: {} } }, {}, none)).toBeNull();
  });

  it('refuses an unregistered reducer, naming the ones it could use', () => {
    expect(specRefusal({ aggregate: { a: { from: 'progress.percent', reduce: 'median' } }, max: 1 }, {}, new Set(['spread'])))
      .toBe('aggregate.a reduces with median; one of latest, first, max, min, count, sum, spread');
    expect(specRefusal({ aggregate: { a: { from: 'progress.percent', reduce: 'spread' } }, max: 1 }, {}, new Set(['spread']))).toBeNull();
  });

  it('holds a detail path to what the codec declares, once it declares any', () => {
    const vocabulary = { progress: ['detail.bedC', 'detail.layer'] };
    const agg = (from: string) => ({ aggregate: { a: { from, reduce: 'max' } }, max: 1 });
    expect(specRefusal(agg('progress.detail.bedC'), vocabulary, none)).toBeNull();
    expect(specRefusal(agg('progress.detail.bedc'), vocabulary, none)).toBe('aggregate.a reads progress.detail.bedc, which progress events do not carry');
    expect(specRefusal(agg('progress.detail.anything'), {}, none)).toBeNull();
  });

  it('checks until: on fields, is names and values', () => {
    expect(specRefusal({ until: { on: 'finished', when: { result: 'ok' } } }, {}, none)).toBeNull();
    expect(specRefusal({ until: { on: 'finished', when: { grade: 'A' } } }, {}, none)).toBe('until.when names grade, which finished events do not carry');
    expect(specRefusal({ until: { is: { mood: 'calm' } } } as any, {}, none)).toBe('until.is names mood; one of alarm, presence, ready, lastEvent');
    expect(specRefusal({ until: { any: [{ on: 'finished' }, { is: { alarm: 'loud' } }] } } as any, {}, none)).toBe('until[1].is.alarm cannot be "loud"');
  });
});
