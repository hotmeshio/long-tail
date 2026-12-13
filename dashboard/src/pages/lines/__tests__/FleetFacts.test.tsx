import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { LineIndexRow, LineSummaryMachine } from '../../../api/machines';
import { FleetFacts, fleetTags } from '../FleetFacts';

const machine = (machineId: string, process: string, line?: string): LineSummaryMachine =>
  ({ machineId, process, role: process, address: machineId, addressing: 'declared', ...(line ? { line } : {}) });

const row = {
  siteId: 'site-1', lineId: 'printer', stage: 1, governors: ['printing', 'prioritizing'], source: 'api', version: 5,
  leading: true, enabled: true, updatedAt: '2026-12-12T10:00:00.000Z', machines: [],
  health: { machines: 2, offline: 0, quiet: 0, alarms: 0, people: 0, handoff: 0, command: 0, attention: false },
} as LineIndexRow;

describe('fleetTags', () => {
  it('names each line and process the machines carry, once', () => {
    expect(fleetTags([machine('p1', 'print', 'line-1'), machine('p2', 'print', 'line-2'), machine('p3', 'print')]))
      .toEqual([['line', 'line-1'], ['line', 'line-2'], ['process', 'print']]);
  });
});

describe('FleetFacts', () => {
  it('shows the site, stage, governors, tags and version, each tag a link to Machines filtered on it', () => {
    const onEdit = vi.fn();
    render(<MemoryRouter><FleetFacts siteId="site-1" row={row} machines={[machine('p1', 'print', 'line-01')]} onEdit={onEdit} /></MemoryRouter>);
    const facts = screen.getByRole('group', { name: 'Fleet facts' });
    expect(within(facts).getByText('1')).toBeInTheDocument();
    expect(within(facts).getByText('printing, prioritizing')).toBeInTheDocument();
    expect(within(facts).getByText('api · v5')).toBeInTheDocument();
    expect(within(facts).getByTitle('Machines with line = line-01')).toHaveAttribute('href', `/machines?tags=${encodeURIComponent('{"line":"line-01"}')}`);
    fireEvent.click(within(facts).getByRole('button', { name: 'Edit fleet' }));
    expect(onEdit).toHaveBeenCalled();
  });

  it('leaves out what the fleet has not declared, and the edit for those who may not', () => {
    render(<MemoryRouter><FleetFacts siteId="site-1" row={{ ...row, stage: null, governors: [] }} machines={[]} /></MemoryRouter>);
    const facts = screen.getByRole('group', { name: 'Fleet facts' });
    expect(within(facts).queryByText('stage')).not.toBeInTheDocument();
    expect(within(facts).queryByText('governed by')).not.toBeInTheDocument();
    expect(within(facts).queryByRole('button', { name: 'Edit fleet' })).not.toBeInTheDocument();
  });
});
