import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PLAN_RESPONSE, POLICY, SESSION } from './fixtures';

const createPlan = vi.fn();
const startSession = vi.fn();
let sessionData: { session: typeof SESSION } | undefined;

vi.mock('../../../../../api/retention', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useCreateRetentionPlan: () => ({ mutate: createPlan, isPending: false, error: null }),
  useStartRetentionSession: () => ({ mutate: startSession, isPending: false, error: null, reset: vi.fn() }),
  useRetentionSessionCommand: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useRetentionSession: (id: string | null) => ({ data: id ? sessionData : undefined }),
}));
vi.mock('../../../../../components/common/display/UserName', () => ({ UserName: ({ userId }: { userId: string }) => <span>{userId}</span> }));

import { CleanupWizard } from '../cleanup/CleanupWizard';

function renderWizard(active: typeof SESSION | null = null) {
  const onSchedule = vi.fn();
  render(<CleanupWizard policy={POLICY} appId="durable" active={active} onSchedule={onSchedule} />);
  return { onSchedule };
}

describe('CleanupWizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionData = undefined;
    createPlan.mockImplementation((_req, opts) => opts.onSuccess(PLAN_RESPONSE));
  });

  it('starts on the scope screen with Review and no delete control', () => {
    renderWizard();
    expect(screen.getByRole('button', { name: 'Review' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Delete…' })).not.toBeInTheDocument();
  });

  it('moves to review after analyzing, then back to scope with its edits intact', () => {
    renderWizard();
    const amount = screen.getAllByRole('spinbutton')[0];
    fireEvent.change(amount, { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(createPlan).toHaveBeenCalledWith(
      expect.objectContaining({ appId: 'durable', rehearse: false }),
      expect.anything(),
    );
    expect(screen.getByText(/Removes 1,200 jobs/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit scope' }));
    expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(120);
  });

  it('reviews the edited scope as a fresh plan', () => {
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit scope' }));
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(createPlan).toHaveBeenCalledTimes(2);
    expect(createPlan.mock.calls[1][0].targets[0]).toEqual({ target: 'jobs', olderThan: { amount: 200, unit: 'days' } });
  });

  it('confirms with the typed phrase and watches the new session', () => {
    startSession.mockImplementation((_req, opts) => {
      sessionData = { session: SESSION };
      opts.onSuccess({ session: SESSION });
    });
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    fireEvent.change(screen.getByLabelText(/Confirmation/), { target: { value: 'DELETE 1,200 FROM durable' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));
    expect(startSession).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'signed-token', confirm: 'DELETE 1,200 FROM durable' }),
      expect.anything(),
    );
    expect(screen.getByText('Session in progress')).toBeInTheDocument();
  });

  it('shows a session already running instead of the scope', () => {
    renderWizard(SESSION);
    expect(screen.getByText('Session in progress')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review' })).not.toBeInTheDocument();
  });
});
