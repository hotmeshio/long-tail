import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FigureTile } from '../FigureTile';

const base = { label: 'Worker streams', short: 'Worker', tiny: 'Wrk', value: '5.7 MB', lines: ['2,400 rows', 'Oldest 3d ago'] };

describe('FigureTile', () => {
  it('shows the label, the value and its lines, with the lines kept for the wall width', () => {
    render(<FigureTile {...base} />);
    expect(screen.getByText('Worker streams').className).toContain('@wall:block');
    expect(screen.getByText('5.7 MB')).toBeInTheDocument();
    expect(screen.getByText('2,400 rows').className).toMatch(/hidden @wall:block/);
  });

  it('carries a short and a tiny label for narrower containers', () => {
    render(<FigureTile {...base} />);
    expect(screen.getByText('Worker').className).toContain('@grp-cols:inline');
    expect(screen.getByText('Wrk').className).toContain('@grp-cols:hidden');
  });

  it('renders one label when short and tiny agree, and one value without a compact form', () => {
    render(<FigureTile {...base} short="Jobs" tiny="Jobs" />);
    expect(screen.getAllByText('Jobs')).toHaveLength(1);
    expect(screen.getAllByText('5.7 MB')).toHaveLength(1);
  });

  it('swaps in the compact value for the tightest containers', () => {
    render(<FigureTile {...base} compactValue="6M" />);
    expect(screen.getByText('5.7 MB').className).toContain('hidden @grp-cols:inline');
    expect(screen.getByText('6M').className).toContain('@grp-cols:hidden');
  });

  it('fills with the accent, or outlines in the warning tone', () => {
    const { container, rerender } = render(<FigureTile {...base} accent title="details" />);
    const tile = container.firstElementChild!;
    expect(tile.className).toContain('bg-accent');
    expect(tile.getAttribute('title')).toBe('details');
    rerender(<FigureTile {...base} warning />);
    expect(container.firstElementChild!.className).toContain('border-status-warning');
    expect(screen.getByText('5.7 MB').className).toContain('text-status-warning');
  });
});
