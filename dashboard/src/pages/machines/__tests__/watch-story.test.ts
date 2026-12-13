import { describe, it, expect } from 'vitest';
import { clauseKind, deadlineOf, durationMs, durationText, endingOf, eventKind, keptOf, trackedOf } from '../watch-story';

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
      { code: 'on:started|queued', text: 'a job starts or a job is queued' },
      { code: 'is:alarm=raised', text: 'an alarm is raised' },
      { code: 'after:1d', text: 'a day passes' },
    ]);
  });

  it('reads a flat ending as all of its parts, and names lastEvent and unknown fields plainly', () => {
    const ending = endingOf({ on: 'finished', is: { lastEvent: 'started', bay: ['A', 'B'] } });
    expect(ending?.mode).toBe('all');
    expect(ending?.clauses.map((c) => c.text)).toEqual([
      'a job finishes',
      'its last job event is started, including one heard before this state',
      'bay is A or B',
    ]);
    expect(endingOf(undefined)).toBeNull();
    expect(endingOf({})).toBeNull();
  });

  it('reads aggregate comparisons, event filters and readiness', () => {
    const ending = endingOf({ any: [{ aggregate: 'stops', gte: 1 }, { on: 'progress', when: { stage: ['cooling', 'done'] } }, { is: { ready: true } }] });
    expect(ending?.clauses).toEqual([
      { code: 'aggregate:stops>=1', text: 'stops reaches 1' },
      { code: 'on:progress when stage=cooling|done', text: 'progress is reported with stage cooling or done' },
      { code: 'is:ready=true', text: 'it is ready for a job' },
    ]);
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

  it('reads a duration in milliseconds and dates an after clause from when the watch opened', () => {
    expect(durationMs('6h')).toBe(6 * 3_600_000);
    expect(durationMs('soon')).toBeNull();
    expect(deadlineOf('after:1d', '2026-12-12T10:00:00.000Z')).toBe('2026-12-13T10:00:00.000Z');
    expect(deadlineOf('is:alarm=raised', '2026-12-12T10:00:00.000Z')).toBeNull();
    expect(deadlineOf('after:1d', null)).toBeNull();
  });

  it('names what each clause is about, so it can carry an icon', () => {
    expect(clauseKind('is:alarm=raised')).toBe('alarm');
    expect(clauseKind('is:presence=offline')).toBe('offline');
    expect(clauseKind('is:presence=online')).toBe('online');
    expect(clauseKind('is:ready=true')).toBe('ready');
    expect(clauseKind('is:bay=A')).toBe('state');
    expect(clauseKind('after:6h')).toBe('timer');
    expect(clauseKind('aggregate:stops>=1')).toBe('count');
    expect(clauseKind('on:started|queued')).toBe('job');
    expect(clauseKind('on:progress when stage=done')).toBe('progress');
    expect(clauseKind('on:custom')).toBe('event');
    expect(clauseKind('any')).toBe('group');
    expect(eventKind('alarm')).toBe('alarm');
  });

  it('reads an alarm filtered on its state as one phrase, and gives an unknown event its article', () => {
    expect(endingOf({ any: [{ on: 'alarm', when: { state: 'raised' } }, { on: 'alarm', when: { state: ['raised', 'cleared'] } }] })?.clauses.map((c) => c.text))
      .toEqual(['an alarm is raised', 'an alarm is raised or an alarm clears']);
    expect(endingOf({ on: 'alarm', when: { code: 'E1' } })?.clauses[0].text).toBe('an alarm event with code E1');
    expect(endingOf({ on: 'unload' })?.clauses[0].text).toBe('an unload event');
    expect(endingOf({ on: 'jam' })?.clauses[0].text).toBe('a jam event');
  });
});
