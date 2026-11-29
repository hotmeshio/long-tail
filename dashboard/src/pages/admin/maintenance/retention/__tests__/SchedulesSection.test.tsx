import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { POLICY, SCHEDULE } from './fixtures';

const updateMutate = vi.fn();
const runMutate = vi.fn();
const removeMutate = vi.fn();
let schedules = [SCHEDULE];

vi.mock('../../../../../api/retention', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRetentionSchedules: () => ({ data: { schedules }, isLoading: false, error: null }),
  useUpdateRetentionSchedule: () => ({ mutate: updateMutate, isPending: false, error: null }),
  useRunRetentionSchedule: () => ({ mutate: runMutate, isPending: false, error: null, reset: vi.fn() }),
  useDeleteRetentionSchedule: () => ({ mutate: removeMutate, isPending: false, error: null, reset: vi.fn() }),
  useRetentionSchedulePreview: () => ({
    data: { confirmPhrase: 'ENABLE Nightly jobs cleanup', problems: [], nextRuns: ['2026-11-29T08:00:00Z'] },
  }),
}));

import { SchedulesSection } from '../schedules/SchedulesSection';

function renderSection() {
  const props = { policy: POLICY, onEdit: vi.fn(), onOpenSession: vi.fn(), onRunStarted: vi.fn() };
  render(<SchedulesSection {...props} />);
  return props;
}

describe('SchedulesSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    schedules = [SCHEDULE];
  });

  it('lists the cadence, next run, and last result', () => {
    const props = renderSection();
    expect(screen.getByText('Nightly jobs cleanup')).toBeInTheDocument();
    expect(screen.getByText('Daily at 08:00 UTC')).toBeInTheDocument();
    expect(screen.getByText(/^Next /)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Completed'));
    expect(props.onOpenSession).toHaveBeenCalledWith('session-0');
  });

  it('turns off without ceremony', () => {
    renderSection();
    fireEvent.click(screen.getByRole('switch', { name: 'Turn off Nightly jobs cleanup' }));
    expect(updateMutate).toHaveBeenCalledWith({ id: 'schedule-1', patch: { enabled: false } });
  });

  it('turns on only through the typed phrase', () => {
    schedules = [{ ...SCHEDULE, enabled: false }];
    renderSection();
    fireEvent.click(screen.getByRole('switch', { name: 'Turn on Nightly jobs cleanup' }));
    expect(updateMutate).not.toHaveBeenCalled();
    const turnOn = screen.getByRole('button', { name: 'Turn on' });
    expect(turnOn).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Confirmation/), { target: { value: 'ENABLE Nightly jobs cleanup' } });
    fireEvent.click(turnOn);
    expect(updateMutate).toHaveBeenCalledWith(
      { id: 'schedule-1', patch: { enabled: true, confirm: 'ENABLE Nightly jobs cleanup' } },
      expect.anything(),
    );
  });

  it('runs now after one confirmation', () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Run Nightly jobs cleanup now' }));
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
    expect(runMutate).toHaveBeenCalledWith('schedule-1', expect.anything());
  });

  it('edits and deletes from the row', () => {
    const props = renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Nightly jobs cleanup' }));
    expect(props.onEdit).toHaveBeenCalledWith(SCHEDULE);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Nightly jobs cleanup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(removeMutate).toHaveBeenCalledWith('schedule-1', expect.anything());
  });

  it('says why a schedule turned itself off', () => {
    schedules = [{ ...SCHEDULE, enabled: false, consecutiveFailures: 3 }];
    renderSection();
    expect(screen.getByText(/Turned off after 3 failed runs in a row/)).toBeInTheDocument();
  });
});
