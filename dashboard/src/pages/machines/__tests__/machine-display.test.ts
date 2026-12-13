import { describe, it, expect } from 'vitest';
import { attributesLine, conditionOf, groupMachines, machineSortOptions, machineTone, stateOrder } from '../machine-display';
import { machine } from './fixtures';

describe('machine display', () => {
  it('reads a machine\'s tone: out of service, attention, at work, idle', () => {
    expect(machineTone(machine('p1', { enabled: false }))).toBe('disabled');
    expect(machineTone(machine('p1', { health: { ...machine('p1').health, alarms: 1, attention: true } }))).toBe('attention');
    expect(machineTone(machine('p1', { health: { ...machine('p1').health, working: 1 } }))).toBe('working');
    expect(machineTone(machine('p1'))).toBe('idle');
  });

  it('says what is wrong in a few words, and nothing when nothing is', () => {
    expect(conditionOf(machine('p1'))).toBe('');
    expect(conditionOf(machine('p1', { enabled: false, health: { ...machine('p1').health, offline: true, alarms: 2, people: 1 } })))
      .toBe('out of service · offline · 2 alarms · 1 open escalation');
    expect(conditionOf(machine('p1', { health: { ...machine('p1').health, holds: 1, heldFor: 'plate waits', attention: true } }))).toBe('held');
  });

  it('puts attributes on one line', () => {
    expect(attributesLine({ model: 'X1', bay: 3, heated: true, sealed: false })).toBe('model X1 · bay 3 · heated yes · sealed no');
  });

  it('groups by fleet, process or state, in page order, and not when attention orders the page', () => {
    const rows = [machine('p1', { state: 'printing' }), machine('p2', { state: 'idling', health: { ...machine('p2').health, attention: true } }), machine('p3', { state: 'printing' })];
    expect(groupMachines(rows, 'state')!.map((g) => [g.label, g.machines.length, g.attention])).toEqual([['printing', 2, 0], ['idling', 1, 1]]);
    expect(groupMachines(rows, 'fleet')!.map((g) => g.label)).toEqual(['shop | printers']);
    const lined = [machine('p1', { line: 'line-1' }), machine('p2', { line: 'line-2' }), machine('p3', { line: 'line-1' })];
    expect(groupMachines(lined, 'fleet')!.map((g) => [g.path, g.machines.length])).toEqual([[['shop', 'line-1', 'printers'], 2], [['shop', 'line-2', 'printers'], 1]]);
    expect(groupMachines([machine('p4')], 'state')![0].label).toBe('no twin');
    expect(groupMachines(rows, 'attention')).toBeNull();
  });

  it('orders state counts most first, machines with no twin last', () => {
    expect(stateOrder({ none: 9, idling: 2, printing: 5 }).map(([s]) => s)).toEqual(['printing', 'idling', 'none']);
  });

  it('groups by a tag the fleets stamp, machines without it in their own band', () => {
    const rows = [machine('p1', { tags: { cell: 'print' } }), machine('p2', { tags: { cell: 'print' } }), machine('p3', { tags: {} })];
    expect(groupMachines(rows, 'tag:cell')!.map((g) => [g.label, g.machines.length])).toEqual([['print', 2], ['No cell', 1]]);
  });

  it('offers a group for each declared facet the named sorts do not cover', () => {
    const values = machineSortOptions(['line', 'cell', 'plate_type']).map((o) => [o.value, o.label]);
    expect(values.slice(-2)).toEqual([['tag:cell', 'Cell'], ['tag:plate_type', 'Plate type']]);
    expect(values.some(([v]) => v === 'tag:line')).toBe(false);
  });
});
