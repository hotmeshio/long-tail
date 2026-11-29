import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ConfirmDialog } from '../ConfirmDialog';
import { POLICY, PLAN_RESPONSE } from './fixtures';

function renderDialog(onConfirm = vi.fn()) {
  render(
    <ConfirmDialog
      open
      response={PLAN_RESPONSE}
      policy={POLICY}
      onClose={vi.fn()}
      onConfirm={onConfirm}
      starting={false}
      error={null}
    />,
  );
  return onConfirm;
}

describe('ConfirmDialog', () => {
  it('shows the phrase and keeps delete disabled until it matches', () => {
    renderDialog();
    expect(screen.getAllByText('DELETE 1,200 FROM durable').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Delete permanently' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Confirmation/), { target: { value: 'DELETE 1,201 FROM durable' } });
    expect(screen.getByRole('button', { name: 'Delete permanently' })).toBeDisabled();
  });

  it('starts the session with the phrase and default pacing once it matches', () => {
    const onConfirm = renderDialog();
    fireEvent.change(screen.getByLabelText(/Confirmation/), { target: { value: 'delete 1,200 from durable' } });
    const button = screen.getByRole('button', { name: 'Delete permanently' });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onConfirm).toHaveBeenCalledWith('delete 1,200 from durable', {
      targetBatchMs: 300,
      maxRowsPerBatch: 25000,
      restRatio: 1,
      maxMinutes: null,
    });
  });

  it('keeps pacing folded until asked, and blocks the run while a value is out of bounds', () => {
    renderDialog();
    const pacing = screen.getByRole('button', { name: /Pacing: gentle defaults/ });
    expect(pacing).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(pacing);
    fireEvent.change(screen.getByLabelText(/Confirmation/), { target: { value: 'DELETE 1,200 FROM durable' } });
    fireEvent.change(screen.getByLabelText('Target batch time (ms)'), { target: { value: '10' } });
    expect(screen.getByRole('button', { name: 'Delete permanently' })).toBeDisabled();
    expect(screen.getByText(/Enter a value from 50 to 5,000/)).toBeInTheDocument();
  });

  it('states the impact and guardrails', () => {
    renderDialog();
    expect(screen.getByText(/gone for good/)).toBeInTheDocument();
    expect(screen.getByText(/Replication lag above 1,024 MB/)).toBeInTheDocument();
    expect(screen.getByText('284,000')).toBeInTheDocument();
  });
});
