import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { LTEscalationRecord } from '../../../api/types';
import { splitByActor } from '../history-kinds';
import { NowSection } from '../MachineNow';
import { machine } from './fixtures';

const at = '2026-12-11T12:35:00.000Z';
const row = (id: string, type: string, description: string) =>
  ({ id, type, subtype: null, role: 'gantry', status: 'pending', description, created_at: at, metadata: { machineId: 'g1' } }) as unknown as LTEscalationRecord;

const ready = row('r1', 'machine-ready', 'g1 is ready: the machine said it is ready');
const job = row('j1', 'handoff', 'g1 swaps the plate on PRN-001');
const hold = row('h1', 'machine-hold', 'g1 held: plate PL-7 waits');

describe('splitByActor', () => {
  it('sets the gateway\'s readies, jobs and commands apart from rows a person acts on', () => {
    const command = row('c1', 'machine-command', 'g1 snapshot');
    expect(splitByActor([ready, hold, job, command])).toEqual({ people: [hold], machine: [ready, job, command] });
  });
});

describe('NowSection', () => {
  it('lists a person\'s rows open and keeps the gateway\'s bookkeeping folded until asked', () => {
    render(
      <MemoryRouter>
        <NowSection open={[ready, hold, job]} machine={machine('g1')} onOpen={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Also open on g1 · 1')).toBeInTheDocument();
    expect(screen.getByText('g1 held: plate PL-7 waits')).toBeInTheDocument();
    expect(screen.getByText('Machine bookkeeping · 2')).toBeInTheDocument();
    expect(screen.queryByText('g1 is ready: the machine said it is ready')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getByText('g1 is ready: the machine said it is ready')).toBeInTheDocument();
    expect(screen.getByText('g1 swaps the plate on PRN-001')).toBeInTheDocument();
  });

  it('leaves the bookkeeping band out when the gateway keeps nothing open', () => {
    render(
      <MemoryRouter>
        <NowSection open={[hold]} machine={machine('g1')} onOpen={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/Machine bookkeeping/)).not.toBeInTheDocument();
  });
});
