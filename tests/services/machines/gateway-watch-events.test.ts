import { describe, expect, it } from 'vitest';

import { watchEventsOf } from '../../../services/machines/gateway/watch/events';
import { buildEnvelope, type MessageKind } from '../../../lib/machines/protocol';

const ident = { siteId: 's1', lineId: 'l1', machineId: 'm1' };
const parsed = (kind: MessageKind, key?: string) => ({ ident, kind, ...(key ? { key } : {}) });
const env = (body: Record<string, unknown>) => buildEnvelope(ident, body, { id: 'e1', at: '2026-12-03T10:00:00.000Z' });

describe('watchEventsOf', () => {
  it('reads a job event as its kind, with the machine and the time', () => {
    expect(watchEventsOf(parsed('job'), env({ event: 'started', unitId: 'U1' }))).toEqual([{
      kind: 'started', id: 'e1', at: '2026-12-03T10:00:00.000Z', machineId: 'm1',
      body: { event: 'started', unitId: 'U1', kind: 'started', at: '2026-12-03T10:00:00.000Z', machineId: 'm1' },
    }]);
  });

  it('reads progress as progress, stage, or both, each with its own id', () => {
    const kinds = (body: Record<string, unknown>) => watchEventsOf(parsed('job'), env({ event: 'progress', ...body })).map((e) => [e.kind, e.id]);
    expect(kinds({ percent: 40 })).toEqual([['progress', 'e1']]);
    expect(kinds({ stage: 'heating' })).toEqual([['stage', 'e1']]);
    expect(kinds({ percent: 40, stage: 'heating' })).toEqual([['progress', 'e1:progress'], ['stage', 'e1:stage']]);
    expect(kinds({ remainingSec: 60 })).toEqual([['progress', 'e1']]);
  });

  it('reads an alarm as raised or cleared, its id from the topic', () => {
    expect(watchEventsOf(parsed('alarm', 'A-7'), env({ active: true, level: 'stop' }))[0].body).toMatchObject({ alarmId: 'A-7', state: 'raised', level: 'stop' });
    expect(watchEventsOf(parsed('alarm', 'A-7'), env({ active: false }))[0].body).toMatchObject({ state: 'cleared' });
    expect(watchEventsOf(parsed('alarm', 'A-7'), null)[0].body).toMatchObject({ alarmId: 'A-7', state: 'cleared' });
  });

  it('reads presence as online or offline, and nothing else as an event', () => {
    expect(watchEventsOf(parsed('presence'), env({ online: false }))[0].body.state).toBe('offline');
    expect(watchEventsOf(parsed('snapshot'), env({ jobs: [] }))).toEqual([]);
    expect(watchEventsOf(parsed('reply'), env({ cmdId: 'c' }))).toEqual([]);
  });
});
