import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SessionMonitor } from '../SessionMonitor';
import { COMPLETED_SESSION, SESSION } from './fixtures';

vi.mock('../../../../../components/common/display/UserName', () => ({ UserName: ({ userId }: { userId: string }) => <span>{userId}</span> }));

function renderMonitor(session = SESSION, extra: Partial<Parameters<typeof SessionMonitor>[0]> = {}) {
  const props = { session, onCommand: vi.fn(), commanding: false, commandError: null, ...extra };
  render(<SessionMonitor {...props} />);
  return props;
}

describe('SessionMonitor', () => {
  it('shows live progress, rate, scope and guardrails', () => {
    renderMonitor();
    expect(screen.getByText('Session in progress')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '600');
    expect(screen.getByText('21,000 rows/s')).toBeInTheDocument();
    expect(screen.getByText(/Jobs > 90d · Worker > 90d/)).toBeInTheDocument();
    expect(screen.getByText('Replication lag')).toBeInTheDocument();
  });

  it('says a requested pause waits for the current batch', () => {
    renderMonitor({ ...SESSION, requestedCommand: 'pause' });
    expect(screen.getByText('Pause requested. The current batch finishes first.')).toBeInTheDocument();
  });

  it('pauses, and asks once more before cancelling', () => {
    const props = renderMonitor();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(props.onCommand).toHaveBeenCalledWith('pause');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel…' }));
    expect(screen.getByText(/Deleted rows stay deleted/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel session' }));
    expect(props.onCommand).toHaveBeenCalledWith('cancel');
  });

  it('resumes a paused session and names why it paused', () => {
    const props = renderMonitor({ ...SESSION, status: 'paused', pauseReason: 'Replication lag above 1,024 MB' });
    expect(screen.getByText(/Paused: Replication lag above/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(props.onCommand).toHaveBeenCalledWith('resume');
  });

  it('offers Schedule this and another cleanup once finished', () => {
    const onSchedule = vi.fn();
    const onNewCleanup = vi.fn();
    renderMonitor(COMPLETED_SESSION, { onSchedule, onNewCleanup });
    expect(screen.getByText('Session result')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Schedule this/ }));
    expect(onSchedule).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start another cleanup' }));
    expect(onNewCleanup).toHaveBeenCalled();
  });

  it('lets an interrupted session resume from its saved position', () => {
    const props = renderMonitor({ ...COMPLETED_SESSION, status: 'interrupted', resumable: true });
    expect(screen.getByText(/instance running this session stopped/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(props.onCommand).toHaveBeenCalledWith('resume');
  });
});
