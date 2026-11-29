import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ReviewStep } from '../cleanup/ReviewStep';
import { PLAN_RESPONSE, POLICY } from './fixtures';

function renderReview(extra: Partial<Parameters<typeof ReviewStep>[0]> = {}) {
  const props = {
    response: PLAN_RESPONSE,
    policy: POLICY,
    sessionActive: false,
    stale: false,
    analyzing: false,
    onEditScope: vi.fn(),
    onReanalyze: vi.fn(),
    onStep: vi.fn(),
    onDelete: vi.fn(),
    ...extra,
  };
  render(<ReviewStep {...props} />);
  return props;
}

describe('ReviewStep', () => {
  it('leads with a plain sentence and the big number', () => {
    renderReview();
    expect(screen.getByText(/Removes 1,200 jobs from/)).toBeInTheDocument();
    expect(screen.getByText(/Keeps 255 rows in place/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing after/)).toBeInTheDocument();
    expect(screen.getByText('285,200')).toBeInTheDocument();
    expect(screen.getByText(/Plan expires in/)).toBeInTheDocument();
  });

  it('draws a cutoff ruler per table with readable segments', () => {
    renderReview();
    expect(screen.getByRole('img', { name: /1,200 jobs deleted/ })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /255 rows kept/ })).toBeInTheDocument();
    expect(screen.getByText(/30-day minimum/)).toBeInTheDocument();
  });

  it('keeps table details folded until asked', () => {
    renderReview();
    const details = screen.getByRole('button', { name: /Details: what stays/ });
    expect(details).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(details);
    expect(details).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Kept in place')).toBeInTheDocument();
  });

  it('opens the confirmation from Delete and returns to scope from Edit scope', () => {
    const props = renderReview();
    fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    expect(props.onDelete).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Edit scope' }));
    expect(props.onEditScope).toHaveBeenCalled();
  });

  it('holds Delete when the scope changed after the plan', () => {
    renderReview({ stale: true });
    expect(screen.getByRole('button', { name: 'Delete…' })).toBeDisabled();
    expect(screen.getByText(/scope changed after this plan/)).toBeInTheDocument();
  });

  it('holds Delete while another session runs', () => {
    renderReview({ sessionActive: true });
    expect(screen.getByRole('button', { name: 'Delete…' })).toBeDisabled();
    expect(screen.getByText(/A session is running/)).toBeInTheDocument();
  });
});
