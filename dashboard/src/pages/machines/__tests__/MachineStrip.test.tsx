import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MachineStrip } from '../MachineStrip';
import { machine } from './fixtures';

const strip = () => screen.getByRole('region', { name: 'Machine overview' });
const tiles = () => Array.from(strip().firstElementChild!.children) as HTMLElement[];

describe('MachineStrip', () => {
  it('keeps all five figures on one row at every width', () => {
    render(<MachineStrip machine={machine('p1')} open={[]} />);
    const grid = strip().firstElementChild!;
    expect(tiles()).toHaveLength(5);
    expect(grid.className).toMatch(/(^| )grid-cols-5( |$)/);
    expect(grid.className).not.toMatch(/grid-cols-[1-4]\b/);
  });

  it('fills the state figure with the accent and outlines the rest', () => {
    render(<MachineStrip machine={machine('p1', { state: 'printing' })} open={[]} />);
    const [state, ...rest] = tiles();
    expect(state.className).toContain('bg-accent');
    expect(within(state).getByText('printing')).toBeInTheDocument();
    expect(rest.every((t) => t.className.includes('border') && !t.className.includes('bg-accent'))).toBe(true);
  });

  it('steps down to short labels and a compact service value for narrow containers', () => {
    render(<MachineStrip machine={machine('p1')} open={[]} />);
    expect(within(strip()).getByText('Cmds')).toBeInTheDocument();
    expect(within(strip()).getByText('Cond')).toBeInTheDocument();
    expect(within(strip()).getByText('Svc')).toBeInTheDocument();
    expect(within(strip()).getByText('in service')).toBeInTheDocument();
    expect(within(strip()).getByText('in')).toBeInTheDocument();
  });

  it('carries each figure\'s lines in its title for the widths that hide them', () => {
    const held = machine('p1', { health: { ...machine('p1').health, holds: 1, people: 1, heldFor: 'plate PL-7 waits for the gantry', attention: true } });
    render(<MachineStrip machine={held} open={[]} />);
    const condition = tiles()[3];
    expect(condition.getAttribute('title')).toBe('Condition: Held: plate PL-7 waits for the gantry. 1 escalation for a person.');
    expect(condition.className).toContain('border-status-warning');
  });

  it('names what the twin waits on when no watch is open', () => {
    const parked = { id: 's1', type: 'machine-service', role: 'printer-service', status: 'pending', created_at: '2026-12-04T15:42:00.000Z', metadata: { machineState: 'unplated' } };
    render(<MachineStrip machine={machine('p1', { state: 'unplated' })} open={[parked as never]} />);
    expect(tiles()[0].getAttribute('title')).toMatch(/^State: unplated, waiting on printer-service\./);
  });
});
