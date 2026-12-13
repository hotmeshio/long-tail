import { describe, expect, it } from 'vitest';

import { commandTarget } from '../../../services/machines/commands';
import { ROW_TYPE } from '../../../services/machines/contracts';
import { durationMs, machineWatch, templateFields, watchShapeRefusal } from '../../../services/machines/watch';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';

const press = commandTarget(DEMO_FLEET, 'press-01');

describe('machineWatch', () => {
  it('builds a watch row on the machine’s role, its spec in the envelope and only facets in metadata', () => {
    const spec = { take: { started: {} }, until: { on: 'finished' as const } };
    expect(machineWatch(press, spec)).toEqual({
      role: 'line-bond', type: ROW_TYPE.MACHINE_WATCH, description: 'press-01 is watched', priority: 3,
      metadata: { siteId: 'site-1', lineId: 'line-1', fleetId: 'line-1', machineId: 'press-01' },
      envelope: { watch: spec },
    });
    expect(machineWatch(press, spec, 'the print on press-01').description).toBe('the print on press-01');
  });

  it('throws on a malformed spec, naming the machine and the mistake', () => {
    expect(() => machineWatch(press, { take: { printing: {} } } as any)).toThrow('machineWatch(press-01): take names printing; one of');
  });
});

describe('watchShapeRefusal', () => {
  it.each([
    [{}, 'a watch takes nothing and never ends: give it take, until or max'],
    [{ take: { progress: { step: 120 } } }, 'take.progress.step is a percent between 0 and 100, on progress only'],
    [{ take: { started: { step: 10 } } }, 'take.started.step is a percent between 0 and 100, on progress only'],
    [{ take: { started: { keep: 'jobId' } } }, 'take.started.keep is not a list of fields'],
    [{ aggregate: { a: { from: 'progress' } }, max: 1 }, 'aggregate.a needs from and reduce'],
    [{ aggregate: { a: { from: 'progress', reduce: 'max' } }, max: 1 }, 'aggregate.a: max reads a field; name one (progress.percent)'],
    [{ until: { on: 'done' } }, 'until.on names done; one of'],
    [{ until: { after: 'soon' } }, 'until.after is not a duration (30s, 15m, 6h)'],
    [{ until: { aggregate: 'x', gt: 1 } }, 'until compares x, which the watch does not aggregate'],
    [{ until: { any: [] } }, 'until: any and all take a list of conditions'],
    [{ until: { all: [{ on: 'finished' }, { soon: true }] } }, 'until.all[1] is not a condition: on, is, aggregate, after, any or all'],
    [{ max: 0 }, 'max is a whole number above 0'],
  ])('refuses %j', (spec, reason) => {
    expect(watchShapeRefusal(spec)).toContain(reason);
  });

  it('accepts a full spec', () => {
    expect(watchShapeRefusal({
      take: { progress: { key: 'p:{step}', step: 10, keep: ['percent'] }, alarm: { when: { level: ['stop', 'critical'] } } },
      aggregate: { pct: { from: 'progress.percent', reduce: 'latest' }, alarms: { from: 'alarm', reduce: 'count' } },
      until: { any: [{ on: ['finished', 'withdrawn'] }, { is: { alarm: 'raised' } }, { aggregate: 'alarms', gte: 2 }, { after: '6h' }] },
      max: 40, jobId: 'J1',
    })).toBeNull();
  });
});

describe('durations and templates', () => {
  it('reads a duration in ms', () => {
    expect([durationMs(500), durationMs('250ms'), durationMs('30s'), durationMs('15m'), durationMs('6h'), durationMs('1d')])
      .toEqual([500, 250, 30_000, 900_000, 21_600_000, 86_400_000]);
    expect([durationMs('6 hours'), durationMs(-1), durationMs(null)]).toEqual([null, null, null]);
  });

  it('names a template’s fields', () => {
    expect(templateFields('progress:{unitId}:{step}')).toEqual(['unitId', 'step']);
    expect(templateFields('{detail.layer}-x')).toEqual(['detail.layer']);
    expect(templateFields('fixed')).toEqual([]);
  });
});
