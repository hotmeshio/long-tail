import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { OverviewStrip } from '../OverviewStrip';
import { OVERVIEW, POLICY } from './fixtures';

function tiles() {
  const region = screen.getByRole('region', { name: 'Table overview' });
  return Array.from(region.firstElementChild!.children) as HTMLElement[];
}

describe('OverviewStrip', () => {
  it('shows a tile per table, escalations included, plus the session tile', () => {
    render(<OverviewStrip data={OVERVIEW} policy={POLICY} onOpenActive={vi.fn()} />);
    expect(tiles()).toHaveLength(5);
    const tile = screen.getByText('Ended escalations').parentElement!;
    expect(tile).toHaveTextContent('5.7 MB');
    expect(tile).toHaveTextContent('2,400 rows');
    expect(tile.getAttribute('title')).toMatch(/Every app shares this table/);
  });

  it('fills the four table tiles with the theme accent and keeps the session tile neutral', () => {
    render(<OverviewStrip data={OVERVIEW} policy={POLICY} onOpenActive={vi.fn()} />);
    const all = tiles();
    expect(all.slice(0, 4).every((t) => t.className.includes('bg-accent') && t.className.includes('text-text-inverse'))).toBe(true);
    expect(all[4].className).not.toContain('bg-accent');
    expect(all[4].className).toContain('border');
  });

  it('carries a short label pill for narrow containers, and the details in the title', () => {
    render(<OverviewStrip data={OVERVIEW} policy={POLICY} onOpenActive={vi.fn()} />);
    expect(screen.getByText('Escalations')).toBeInTheDocument();
    expect(screen.getByText('Jobs')).toBeInTheDocument();
    const jobs = screen.getByText('Jobs and attributes').parentElement!;
    expect(jobs.getAttribute('title')).toMatch(/^Jobs and attributes: .* rows, .* dead rows awaiting vacuum$/);
  });

  it('steps down to tiny labels and compact figures for the tightest containers', () => {
    render(<OverviewStrip data={OVERVIEW} policy={POLICY} onOpenActive={vi.fn()} />);
    expect(screen.getByText('Wrk')).toBeInTheDocument();
    expect(screen.getByText('Esc')).toBeInTheDocument();
    expect(screen.getByText('Sess')).toBeInTheDocument();
    expect(screen.getAllByText('Idle')).toHaveLength(1);
  });

  it('keeps all five tiles on one row at every width', () => {
    render(<OverviewStrip data={OVERVIEW} policy={POLICY} onOpenActive={vi.fn()} />);
    const grid = screen.getByRole('region', { name: 'Table overview' }).firstElementChild!;
    expect(grid.className).toMatch(/(^| )grid-cols-5( |$)/);
    expect(grid.className).not.toMatch(/grid-cols-[1-4]\b/);
  });

  it('notes the shared table only on the escalations tile', () => {
    render(<OverviewStrip data={OVERVIEW} policy={POLICY} onOpenActive={vi.fn()} />);
    const jobs = screen.getByText('Jobs and attributes').parentElement!;
    expect(jobs.getAttribute('title')).not.toMatch(/shares/);
  });
});
