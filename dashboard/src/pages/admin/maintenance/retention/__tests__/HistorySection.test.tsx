import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { RetentionSession, RetentionSessionsQuery } from '../../../../../api/retention';
import { COMPLETED_SESSION, SCHEDULE, SESSION } from './fixtures';

const commandMutate = vi.fn();
let sessions: RetentionSession[] = [SESSION];
let total = 1;
let lastQuery: RetentionSessionsQuery | undefined;

vi.mock('../../../../../api/retention', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRetentionSessions: (query: RetentionSessionsQuery) => {
    lastQuery = query;
    return { data: { sessions, total, active: null }, isLoading: false, error: null };
  },
  useRetentionSchedules: () => ({ data: { schedules: [SCHEDULE] } }),
  useRetentionSessionCommand: () => ({ mutate: commandMutate, isPending: false, error: null }),
}));
vi.mock('../../../../../components/common/display/UserName', () => ({
  UserName: ({ userId }: { userId: string }) => <span>{userId}</span>,
}));

import { HistorySection } from '../history/HistorySection';

function Search() {
  return <span data-testid="search">{useLocation().search}</span>;
}

function renderHistory(entry = '/admin/maintenance?section=history') {
  const onOpenSession = vi.fn();
  const onSchedule = vi.fn();
  render(
    <MemoryRouter initialEntries={[entry]}>
      <HistorySection onOpenSession={onOpenSession} onSchedule={onSchedule} />
      <Search />
    </MemoryRouter>,
  );
  return { onOpenSession, onSchedule };
}

describe('HistorySection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessions = [SESSION];
    total = 1;
    lastQuery = undefined;
  });

  it('lists each session with who, scope, progress and status', () => {
    renderHistory();
    expect(screen.getByText(/user-1/)).toBeInTheDocument();
    expect(screen.getByText('Jobs > 90d · Worker > 90d')).toBeInTheDocument();
    expect(screen.getByText('600 / 1,200')).toBeInTheDocument();
    expect(screen.getAllByText('Running').length).toBeGreaterThan(0);
  });

  it('names the schedule behind a scheduled session and the reason a session was skipped', () => {
    sessions = [{ ...COMPLETED_SESSION, kind: 'scheduled', scheduleId: SCHEDULE.id, status: 'skipped', pauseReason: 'another session was running' }];
    renderHistory();
    expect(screen.getByText(/Scheduled by Nightly jobs cleanup/)).toBeInTheDocument();
    expect(screen.getByTitle('Skipped: another session was running')).toBeInTheDocument();
  });

  it('opens details and schedules from a row', () => {
    const { onOpenSession, onSchedule } = renderHistory();
    fireEvent.click(screen.getByRole('button', { name: 'Open session details' }));
    expect(onOpenSession).toHaveBeenCalledWith('session-1');
    fireEvent.click(screen.getByRole('button', { name: 'Run this on a cadence' }));
    expect(onSchedule).toHaveBeenCalledWith(SESSION);
  });

  it('offers Resume only for a resumable session', () => {
    sessions = [{ ...COMPLETED_SESSION, status: 'interrupted', resumable: true }];
    renderHistory();
    fireEvent.click(screen.getByRole('button', { name: 'Resume session' }));
    expect(commandMutate).toHaveBeenCalledWith({ id: 'session-0', command: 'resume' });
  });

  it('asks for the first page of 25 by default', () => {
    renderHistory();
    expect(lastQuery).toEqual({ status: undefined, kind: undefined, limit: 25, offset: 0 });
  });

  it('reads filters and the page from the URL, so a link lands on the same view', () => {
    renderHistory('/admin/maintenance?section=history&status=failed&kind=scheduled&page=3');
    expect(lastQuery).toEqual({ status: 'failed', kind: 'scheduled', limit: 25, offset: 50 });
  });

  it('writes a filter to the URL and returns to the first page', () => {
    renderHistory('/admin/maintenance?section=history&page=2');
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'completed' } });
    const search = screen.getByTestId('search').textContent ?? '';
    expect(search).toContain('status=completed');
    expect(search).toContain('section=history');
    expect(search).not.toContain('page=');
  });

  it('shows the standard pagination with the total', () => {
    total = 60;
    renderHistory();
    expect(screen.getByText(/of 60/)).toBeInTheDocument();
  });

  it('points to New cleanup when there is no history yet', () => {
    sessions = [];
    total = 0;
    renderHistory();
    expect(screen.getByText(/Sessions appear here once a cleanup runs/)).toBeInTheDocument();
  });

  it('speaks to the filters when they match nothing', () => {
    sessions = [];
    total = 0;
    renderHistory('/admin/maintenance?section=history&status=failed');
    expect(screen.getByText('Sessions matching these filters appear here.')).toBeInTheDocument();
  });
});
