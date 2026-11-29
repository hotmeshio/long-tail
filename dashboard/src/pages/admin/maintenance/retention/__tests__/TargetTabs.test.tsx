import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { RetentionTarget } from '../../../../../api/retention';
import { TargetTabs } from '../cleanup/TargetTabs';
import { TARGET_ORDER, defaultScope, summarizeTargetScope, type TargetScope } from '../helpers';
import { POLICY } from './fixtures';

const NOW = new Date('2026-11-28T12:00:00Z');

function Harness({ initial }: { initial?: (s: TargetScope) => TargetScope }) {
  const [scopes, setScopes] = useState(() => POLICY.targets.map((p) => (initial ? initial(defaultScope(p)) : defaultScope(p))));
  const update = (target: RetentionTarget, next: TargetScope) =>
    setScopes((prev) => prev.map((s) => (s.target === target ? next : s)));
  return <TargetTabs policy={POLICY} targets={TARGET_ORDER} scopes={scopes} now={NOW} onUpdate={update} />;
}

describe('TargetTabs', () => {
  it('shows one tab per table with its on/off box and a summary', () => {
    render(<Harness />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(4);
    expect(screen.getByLabelText('Include Jobs and attributes')).toBeChecked();
    expect(within(tabs[0]).getByText('Older than 90 days')).toBeInTheDocument();
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('turning a table off keeps its settings in view, disabled, and the box turns it back on', () => {
    render(<Harness />);
    fireEvent.click(screen.getByLabelText('Include Jobs and attributes'));
    expect(within(screen.getAllByRole('tab')[0]).getByText('Kept as is')).toBeInTheDocument();
    const settings = screen.getByRole('group', { name: 'Jobs and attributes settings' });
    expect(settings).toBeDisabled();
    expect(within(settings).getByDisplayValue('90')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Include/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Include Jobs and attributes'));
    expect(screen.getByRole('group', { name: 'Jobs and attributes settings' })).not.toBeDisabled();
  });

  it('keeps every pane mounted in one place so switching tabs moves nothing', () => {
    render(<Harness />);
    const panels = screen.getAllByRole('tabpanel', { hidden: true });
    expect(panels).toHaveLength(4);
    expect(panels.filter((p) => p.getAttribute('aria-hidden') === 'true')).toHaveLength(3);
    fireEvent.click(screen.getByRole('tab', { name: /Engine messages/ }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Processed engine messages.');
  });

  it('opens a table from its tab and moves between tabs with the arrow keys', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: /Worker messages/ }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Processed worker messages.');
    expect(within(screen.getByRole('tabpanel')).getByText('Dead letters')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('tab', { name: /Worker messages/ }), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: /Engine messages/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Engine messages/ })).toHaveFocus();
  });

  it('keeps the tabs on one row with short labels for narrow widths and full names for readers', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist').className).toContain('flex-nowrap');
    const worker = screen.getByRole('tab', { name: 'Worker messages: Older than 90 days' });
    expect(within(worker).getByText('Worker')).toBeInTheDocument();
    expect(worker.className).toContain('whitespace-nowrap');
  });

  it('flags a tab whose age is inside the minimum', () => {
    render(<Harness initial={(s) => (s.target === 'jobs' ? { ...s, amount: '5' } : s)} />);
    expect(within(screen.getAllByRole('tab')[0]).getByText('Inside the 30-day minimum')).toBeInTheDocument();
  });
});

describe('TargetTabs escalations', () => {
  it('starts escalations unchecked and ghosted, with its settings in view', () => {
    render(<Harness />);
    expect(screen.getByLabelText('Include Ended escalations')).not.toBeChecked();
    const tab = screen.getByRole('tab', { name: /Ended escalations/ });
    expect(within(tab).getByText('Kept as is')).toBeInTheDocument();
    fireEvent.click(tab);
    const settings = screen.getByRole('group', { name: 'Ended escalations settings' });
    expect(settings).toBeDisabled();
    expect(within(settings).getByDisplayValue('180')).toBeInTheDocument();
  });

  it('speaks of ended escalations and offers no dead letters', () => {
    render(<Harness />);
    fireEvent.click(screen.getByLabelText('Include Ended escalations'));
    fireEvent.click(screen.getByRole('tab', { name: /Ended escalations/ }));
    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveTextContent('Choose how long ago an escalation must have ended.');
    expect(panel).toHaveTextContent('This deployment keeps every escalation that ended in the last 90 days.');
    expect(panel).toHaveTextContent(/Deletes escalations that ended before/);
    expect(within(panel).queryByText('Dead letters')).not.toBeInTheDocument();
  });
});

describe('summarizeTargetScope', () => {
  const base = defaultScope(POLICY.targets[0]);

  it('reads an age with the right unit', () => {
    expect(summarizeTargetScope({ ...base, amount: '1', unit: 'months' }, NOW)).toBe('Older than 1 month');
    expect(summarizeTargetScope({ ...base, amount: '6', unit: 'weeks' }, NOW)).toBe('Older than 6 weeks');
  });

  it('asks for input until the scope is complete', () => {
    expect(summarizeTargetScope({ ...base, amount: '' }, NOW)).toBe('Choose an age');
    expect(summarizeTargetScope({ ...base, mode: 'date', date: '' }, NOW)).toBe('Choose a date');
  });

  it('names an exact cutoff', () => {
    expect(summarizeTargetScope({ ...base, mode: 'date', date: '2026-08-30T08:00' }, NOW)).toMatch(/^Before .*2026/);
  });
});
