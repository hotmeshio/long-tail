import { describe, it, expect } from 'vitest';
import type { LineIndexRow } from '../../../api/machines';
import { definitionOf, groupBySiteLine, lineTone, parseDefinition } from '../line-index';

function row(siteId: string, lineId: string, patch: Partial<LineIndexRow['health']> = {}, leading = false): LineIndexRow {
  return {
    siteId, lineId, leading, source: 'code', version: 1, enabled: true, updatedAt: '2026-10-31T10:00:00.000Z',
    machines: [{ machineId: 'm1', process: 'print', role: 'line-print', address: 'm1', addressing: 'declared' }],
    health: { machines: 1, offline: 0, quiet: 0, alarms: 0, people: 0, handoff: 0, command: 0, attention: false, ...patch },
  };
}

describe('lineTone', () => {
  it('reads attention first, then work or a leader, then idle', () => {
    expect(lineTone(row('s', 'a', { attention: true, alarms: 1 }))).toBe('attention');
    expect(lineTone(row('s', 'b', {}, true))).toBe('running');
    expect(lineTone(row('s', 'c', { handoff: 2 }))).toBe('running');
    expect(lineTone(row('s', 'd'))).toBe('idle');
  });
});

const on = (r: LineIndexRow, ...lines: Array<string | null>): LineIndexRow => ({
  ...r,
  machines: lines.map((line, i) => ({ machineId: `m${i + 1}`, process: 'print', role: 'line-print', address: `m${i + 1}`, addressing: 'declared' as const, ...(line ? { line } : {}) })),
  health: { ...r.health, machines: lines.length },
});

describe('groupBySiteLine', () => {
  it('keeps page order and counts attention per site', () => {
    const groups = groupBySiteLine([row('north', 'l1', { attention: true }), row('south', 'l1'), row('north', 'l2')]);
    expect(groups.map((g) => g.siteId)).toEqual(['north', 'south']);
    expect(groups[0].fleets).toBe(2);
    expect(groups[0].attention).toBe(1);
    expect(groups[1].attention).toBe(0);
  });

  it('puts machines that name no line site-wide, ahead of the lines', () => {
    const [site] = groupBySiteLine([on(row('s', 'printer'), 'line-2'), on(row('s', 'spares'), null), on(row('s', 'gantry'), 'line-1')]);
    expect(site.lines.map((l) => l.line)).toEqual([null, 'line-1', 'line-2']);
    expect(site.lines[0].cells.map((c) => c.lineId)).toEqual(['spares']);
  });

  it('runs a line\'s cells in stage order, unstaged last', () => {
    const rows = [
      { ...on(row('s', 'stations'), 'line-1'), stage: 3 },
      { ...on(row('s', 'loose'), 'line-1') },
      { ...on(row('s', 'printer'), 'line-1'), stage: 1 },
      { ...on(row('s', 'gantry'), 'line-1'), stage: 2 },
    ];
    const [site] = groupBySiteLine(rows);
    expect(site.lines[0].cells.map((c) => c.lineId)).toEqual(['printer', 'gantry', 'stations', 'loose']);
  });

  it('shows a fleet under each line its machines name, holding only its machines there', () => {
    const farm = on(row('s', 'printer', { attention: true }), 'line-1', 'line-2', 'line-1');
    const [site] = groupBySiteLine([farm]);
    expect(site.fleets).toBe(1);
    expect(site.lines.map((l) => [l.line, l.cells[0].machines.map((m) => m.machineId), l.cells[0].health.machines])).toEqual([
      ['line-1', ['m1', 'm3'], 2],
      ['line-2', ['m2'], 1],
    ]);
    expect(site.lines.map((l) => l.attention)).toEqual([1, 1]);
  });
});

describe('parseDefinition', () => {
  it('names what a definition is missing', () => {
    expect(parseDefinition('{')).toMatchObject({ ok: false });
    expect(parseDefinition('[]')).toMatchObject({ ok: false, message: 'The definition must be an object.' });
    expect(parseDefinition('{"lineId":"l"}')).toMatchObject({ ok: false, message: 'siteId is required.' });
    expect(parseDefinition('{"siteId":"s","lineId":"l","machines":[]}')).toMatchObject({ ok: false });
    expect(parseDefinition('{"siteId":"s","lineId":"l","machines":[{"machineId":"m"}]}')).toMatchObject({ ok: false });
  });

  it('accepts a line with machines that name a process', () => {
    const parsed = parseDefinition('{"siteId":"s","lineId":"l","machines":[{"machineId":"m","process":"print","cycleSec":3}]}');
    expect(parsed.ok).toBe(true);
  });

  it('rebuilds a definition from a row, keeping declared addresses', () => {
    const def = definitionOf({ ...row('s', 'l'), machines: [{ machineId: 'm1', process: 'print', role: 'r', address: 'addr-1', addressing: 'declared' }] });
    expect(def).toEqual({ siteId: 's', fleetId: 'l', machines: [{ machineId: 'm1', process: 'print', address: 'addr-1' }] });
  });
});
