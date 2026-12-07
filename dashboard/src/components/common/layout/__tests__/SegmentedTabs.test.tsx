import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SegmentedTabs } from '../SegmentedTabs';

const TABS = [
  { key: 'now', label: 'Now', icon: <svg data-testid="icon-now" /> },
  { key: 'history', label: 'History', icon: <svg data-testid="icon-history" /> },
  { key: 'plain', label: 'Plain' },
];

describe('SegmentedTabs', () => {
  it('marks the active tab and reports a selection', () => {
    const onChange = vi.fn();
    render(<SegmentedTabs tabs={TABS} active="now" onChange={onChange} aria-label="Sections" />);
    expect(screen.getByRole('tablist', { name: 'Sections' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Now' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect(onChange).toHaveBeenCalledWith('history');
  });

  it('shows every label by default', () => {
    render(<SegmentedTabs tabs={TABS} active="now" onChange={vi.fn()} />);
    expect(screen.getByText('History').className).not.toContain('sr-only');
    expect(screen.getByRole('tab', { name: 'History' })).not.toHaveAttribute('title');
  });

  it('folds inactive labels to their icons in a narrow container when asked, keeping the name', () => {
    render(<SegmentedTabs collapse tabs={TABS} active="now" onChange={vi.fn()} />);
    expect(screen.getByText('History').className).toBe('sr-only @table:not-sr-only');
    expect(screen.getByRole('tab', { name: 'History' })).toHaveAttribute('title', 'History');
    expect(screen.getByText('Now').className).not.toContain('sr-only');
  });

  it('keeps the label of a tab that has no icon', () => {
    render(<SegmentedTabs collapse tabs={TABS} active="now" onChange={vi.fn()} />);
    expect(screen.getByText('Plain').className).not.toContain('sr-only');
  });
});
