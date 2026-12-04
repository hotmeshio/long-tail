import { describe, expect, it } from 'vitest';

import { cloneView, emptyView, seedPayload, updateView } from '../../../services/machines/gateway/watch/machine-view';
import { watchEventsOf } from '../../../services/machines/gateway/watch/events';
import { buildEnvelope, type MessageKind } from '../../../lib/machines/protocol';

const ident = { siteId: 's1', lineId: 'l1', machineId: 'm1' };

function hear(view: ReturnType<typeof emptyView>, kind: MessageKind, body: Record<string, unknown> | null, key?: string) {
  const parsed = { ident, kind, ...(key ? { key } : {}) };
  const env = body ? buildEnvelope(ident, body, { at: '2026-12-03T10:00:00.000Z' }) : null;
  updateView(view, parsed, env, watchEventsOf(parsed, env));
}

describe('the machine view', () => {
  it('keeps the last job event, raised alarms and presence', () => {
    const view = emptyView();
    hear(view, 'presence', { online: true });
    hear(view, 'job', { event: 'progress', percent: 40, unitId: 'U1' });
    hear(view, 'alarm', { active: true }, 'A-1');
    hear(view, 'alarm', { active: true }, 'A-2');
    expect(view.heardAt).toBe('2026-12-03T10:00:00.000Z');
    hear(view, 'alarm', null, 'A-1');
    expect(view).toMatchObject({ online: true, lastEvent: 'progress', alarms: new Set(['A-2']) });
    expect(view.lastJob?.body).toMatchObject({ percent: 40 });
  });

  it('takes a snapshot’s alarms and readiness, and a ready message', () => {
    const view = emptyView();
    hear(view, 'alarm', { active: true }, 'A-1');
    hear(view, 'snapshot', { alarms: ['A-9'], ready: false, jobs: [] });
    expect([...view.alarms]).toEqual(['A-9']);
    expect(view.ready).toBe(false);
    hear(view, 'ready', { ready: true });
    expect(view.ready).toBe(true);
  });

  it('seeds a watch with it, and a copy changes alone', () => {
    const view = emptyView();
    hear(view, 'job', { event: 'finished', result: 'ok', unitId: 'U1' });
    expect(seedPayload(view)).toMatchObject({ kind: 'seed', online: null, alarms: [], ready: null, lastEvent: 'finished', lastJob: { result: 'ok' } });
    const copy = cloneView(view);
    copy.alarms.add('A-1');
    expect(view.alarms.size).toBe(0);
  });
});
