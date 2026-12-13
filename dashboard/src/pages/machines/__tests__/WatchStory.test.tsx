import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { LTEscalationRecord } from '../../../api/types';
import { WatchStory } from '../WatchStory';

const opened = new Date(Date.now() - 60 * 60_000).toISOString();
const watch = (envelope: Record<string, unknown>, metadata: Record<string, unknown> = {}) => ({
  id: 'w1', type: 'machine-watch', subtype: 'idling', role: 'printer', status: 'pending', description: 'p1 idling',
  created_at: opened, workflow_id: 'twin-p1-g2', metadata: { machineId: 'p1', serialNumber: 'PRN-001', ...metadata }, envelope: JSON.stringify(envelope),
}) as unknown as LTEscalationRecord;

const idling = watch({
  watch: {
    take: { alarm: { key: 'alarm:{alarmId}', keep: ['code', 'level'] } },
    until: { any: [{ is: { alarm: 'raised' } }, { is: { presence: 'offline' } }, { after: '1d' }] },
  },
  accumulate_items: {
    seed: { at: opened, payload: { kind: 'seed', online: true, alarms: [], ready: null, lastEvent: null } },
  },
}, { accumulate_count: 1 });

describe('WatchStory', () => {
  it('heads with the current state and time in state, then each transition as its own row', () => {
    render(<WatchStory watch={idling} onOpen={vi.fn()} />);
    const headline = screen.getByTestId('watch-headline');
    expect(headline).toHaveTextContent('idling');
    expect(headline).toHaveTextContent('Time in state 1h');
    expect(screen.getByText('Transitions when any of')).toBeInTheDocument();
    expect(screen.getByText('an alarm is raised')).toBeInTheDocument();
    expect(screen.getByText('it goes offline')).toBeInTheDocument();
    expect(screen.getByText('is:presence=offline')).toBeInTheDocument();
    const timer = screen.getByText('a day passes').closest('li')!;
    expect(timer).toHaveTextContent(/fires in/);
  });

  it('shows what the state captures and its recent events, the first one the machine on entry', () => {
    const onOpen = vi.fn();
    render(<WatchStory watch={idling} onOpen={onOpen} />);
    expect(screen.getByText('Recorded in state · 1')).toBeInTheDocument();
    expect(screen.getByText('alarm').closest('li')).toHaveTextContent('Every alarm event');
    const latest = screen.getByRole('list', { name: 'Recent events' });
    expect(within(latest).getByText(/On entry: online · no alarms/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All events' }));
    expect(onOpen).toHaveBeenCalledWith(idling);
  });

  it('offers Send a command only to a caller who may send one', () => {
    const onCommand = vi.fn();
    const { rerender } = render(<WatchStory watch={idling} onOpen={vi.fn()} onCommand={onCommand} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send a command' }));
    expect(onCommand).toHaveBeenCalled();
    rerender(<WatchStory watch={idling} onOpen={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Send a command' })).not.toBeInTheDocument();
  });

  it('says no events are recorded when the state has none', () => {
    render(<WatchStory watch={watch({ watch: { take: { alarm: { key: 'alarm' } } } })} onOpen={vi.fn()} />);
    expect(screen.getByText('No events recorded.')).toBeInTheDocument();
  });
});
