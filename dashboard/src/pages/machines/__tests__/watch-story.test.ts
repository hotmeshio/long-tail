import { describe, it, expect } from 'vitest';
import { durationText, endingOf, keptOf, trackedOf } from '../watch-story';

describe('watch story', () => {
  it('reads durations as words', () => {
    expect(durationText('1d')).toBe('a day');
    expect(durationText('90m')).toBe('90 minutes');
    expect(durationText('soon')).toBe('soon');
  });

  it('reads an any-of ending as its clauses, each with its code', () => {
    const ending = endingOf({ any: [{ on: ['started', 'queued'] }, { is: { alarm: 'raised' } }, { after: '1d' }] });
    expect(ending?.mode).toBe('any');
    expect(ending?.clauses).toEqual([
      { code: 'on started|queued', text: 'a job starts or a job is queued' },
      { code: 'is alarm=raised', text: 'an alarm is raised' },
      { code: 'after 1d', text: 'a day passes' },
    ]);
  });

  it('reads a flat ending as all of its parts, and names lastEvent and unknown fields plainly', () => {
    const ending = endingOf({ on: 'finished', is: { lastEvent: 'started', bay: ['A', 'B'] } });
    expect(ending?.mode).toBe('all');
    expect(ending?.clauses.map((c) => c.text)).toEqual([
      'a job finishes',
      'its latest job event is started, even before the watch opened',
      'bay is A or B',
    ]);
    expect(endingOf(undefined)).toBeNull();
    expect(endingOf({})).toBeNull();
  });

  it('keeps nested groups as nested clauses', () => {
    const ending = endingOf({ all: [{ on: 'finished' }, { any: [{ after: '2h' }, { is: { presence: 'offline' } }] }] });
    expect(ending?.mode).toBe('all');
    expect(ending?.clauses[1]).toMatchObject({ code: 'any', mode: 'any', clauses: [{ text: '2 hours pass' }, { text: 'it goes offline' }] });
  });

  it('lists what a watch keeps and tracks', () => {
    expect(keptOf({ started: { key: 'started:{jobId}', keep: ['jobId'] }, progress: { step: 10 } })).toEqual([
      { name: 'started', key: 'started:{jobId}', keep: ['jobId'] },
      { name: 'progress', key: 'progress', keep: [], step: 10 },
    ]);
    expect(trackedOf({ percent: { reduce: 'max', from: 'progress.percent' }, orderRef: {} })).toEqual([
      { name: 'percent', reduce: 'max', from: 'progress.percent' },
      { name: 'orderRef', reduce: 'latest', from: 'orderRef' },
    ]);
    expect(keptOf(null)).toEqual([]);
    expect(trackedOf('x')).toEqual([]);
  });
});
