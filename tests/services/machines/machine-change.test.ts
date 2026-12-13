import { describe, it, expect } from 'vitest';

import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { BadMachineChange, applyMachineChange, assertMachineChange } from '../../../services/machines/machine-change';

// A change to one machine's facts: its line, description, and attributes set
// or removed by name. Everything else changes with the whole machine.

const machine = { ...DEMO_FLEET.machines[0], line: 'line-01', attributes: { cell: 'print', position: 3, filament: 'PLA' } };

describe('a machine change', () => {
  it('moves the machine to a line, or clears its line', () => {
    expect(applyMachineChange(machine, { line: 'line-02' }).line).toBe('line-02');
    expect('line' in applyMachineChange(machine, { line: null })).toBe(false);
  });

  it('sets and removes attributes by name and keeps the rest', () => {
    const next = applyMachineChange(machine, { attributes: { set: { cell: 'addon', position: 1 }, remove: ['filament'] } });
    expect(next.attributes).toEqual({ cell: 'addon', position: 1 });
    expect(next.machineId).toBe(machine.machineId);
    expect(next.process).toBe(machine.process);
  });

  it('drops the attributes field when the last one is removed', () => {
    const next = applyMachineChange({ ...machine, attributes: { cell: 'print' } }, { attributes: { remove: ['cell'] } });
    expect('attributes' in next).toBe(false);
  });

  it('leaves a field the change leaves out as it is', () => {
    expect(applyMachineChange(machine, { description: 'Frame printer 1' })).toEqual({ ...machine, description: 'Frame printer 1' });
  });

  it('is refused when it names a field it cannot change', () => {
    expect(() => assertMachineChange({ address: 'x' })).toThrow(BadMachineChange);
    expect(() => assertMachineChange({ enabled: false })).toThrow(/cannot set enabled/);
  });

  it('is refused for a bad line, attribute name or value', () => {
    expect(() => assertMachineChange({ line: 3 })).toThrow(/line is text/);
    expect(() => assertMachineChange({ attributes: { set: { 'bad-name': 1 } } })).toThrow(/not an attribute name/);
    expect(() => assertMachineChange({ attributes: { set: { cell: { a: 1 } } } })).toThrow(/text, a number or true or false/);
    expect(() => assertMachineChange({ attributes: { set: { cell: 'x' }, remove: ['cell'] } })).toThrow(/both set and removed/);
    expect(() => assertMachineChange({ attributes: { add: {} } })).toThrow(/set and remove/);
    expect(() => assertMachineChange(null)).toThrow(/an object/);
  });

  it('accepts every field it can change', () => {
    expect(() => assertMachineChange({ line: 'line-02', description: 'x', attributes: { set: { cell: 'addon', position: 1, active: true }, remove: ['filament'] } })).not.toThrow();
  });
});
