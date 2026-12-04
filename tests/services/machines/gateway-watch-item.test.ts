import { describe, expect, it } from 'vitest';

import { defaultKey, itemFor, renderKey } from '../../../services/machines/gateway/watch/item';
import type { WatchEvent } from '../../../services/machines/gateway/watch/events';

const ev = (kind: string, body: Record<string, any> = {}): WatchEvent => ({ kind, id: 'x', at: 't', machineId: 'm', body: { kind, at: 't', machineId: 'm', ...body } });

describe('an event as an item', () => {
  it('renders a key from the event’s fields, a missing one empty', () => {
    expect(renderKey('stage:{unitId}:{stage}', { unitId: 'U1', stage: 'heating' })).toBe('stage:U1:heating');
    expect(renderKey('{detail.layer}/{missing}', { detail: { layer: 12 } })).toBe('12/');
  });

  it('has a default key for each kind', () => {
    expect(defaultKey('progress')).toBe('progress:{unitId}:{step}');
    expect(defaultKey('alarm')).toBe('alarm:{alarmId}:{state}:{raisedAt}');
    expect(defaultKey('finished')).toBe('finished:{unitId}');
  });

  it('keeps the fields named, or the whole event, with its kind', () => {
    expect(itemFor({ keep: ['result', 'measurements'] }, ev('finished', { unitId: 'U1', result: 'ok', measurements: [], jobId: 'J1' }), 25))
      .toEqual({ itemKey: 'finished:U1', payload: { result: 'ok', measurements: [], kind: 'finished' } });
    expect(itemFor({}, ev('started', { unitId: 'U1' }), 25)?.payload).toMatchObject({ unitId: 'U1', kind: 'started', at: 't', machineId: 'm' });
  });

  it('takes progress at the step it reached, or not at all', () => {
    expect(itemFor({ step: 10 }, ev('progress', { unitId: 'U1', percent: 47 }), 25)).toMatchObject({ itemKey: 'progress:U1:40', payload: { step: 40 } });
    expect(itemFor({}, ev('progress', { unitId: 'U1', percent: 47 }), 25)?.itemKey).toBe('progress:U1:25');
    expect(itemFor({}, ev('progress', { percent: 12 }), 25)).toBeNull();
    expect(itemFor({}, ev('progress', { percent: 100 }), 25)).toBeNull();
  });

  it('takes nothing its when does not match', () => {
    expect(itemFor({ when: { level: ['stop'] } }, ev('alarm', { level: 'warning' }), 25)).toBeNull();
  });
});
