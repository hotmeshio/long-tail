import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { DataTable, type Column, type TableGroup } from '../DataTable';

interface Row { id: string; state: string }

const columns: Column<Row>[] = [
  { key: 'id', label: 'Machine', render: (row) => row.id },
  { key: 'state', label: 'State', render: (row) => row.state },
];

const groups: TableGroup<Row>[] = [
  { key: 'site-1', label: 'site-1', header: <span>site-1</span>, rows: [] },
  { key: 'line-1', label: 'site-1 · line-1', header: <span>line-1 · 2 cells</span>, rows: [{ id: 'p1', state: 'idling' }, { id: 'p2', state: 'printing' }], level: 1 },
  { key: 'line-2', label: 'site-1 · line-2', header: <span>line-2 · 1 cell</span>, rows: [{ id: 'g1', state: 'waiting' }], level: 1 },
];

describe('DataTable groups', () => {
  it('draws one table with one header, a band row before each group, and the rows beneath it', () => {
    render(<DataTable columns={columns} data={[]} groups={groups} keyFn={(row) => row.id} forceCardMode={false} />);
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(screen.getAllByRole('columnheader', { name: 'Machine' })).toHaveLength(1);
    expect(screen.getAllByTestId('table-band')).toHaveLength(3);
    const line1 = screen.getByRole('rowgroup', { name: 'site-1 · line-1' });
    expect(within(line1).getByText('line-1 · 2 cells')).toBeInTheDocument();
    expect(within(line1).getByText('p2')).toBeInTheDocument();
    expect(within(screen.getByRole('rowgroup', { name: 'site-1 · line-2' })).queryByText('p1')).not.toBeInTheDocument();
  });

  it('indents a nested band under the one before it', () => {
    render(<DataTable columns={columns} data={[]} groups={groups} keyFn={(row) => row.id} forceCardMode={false} />);
    const [site, line] = screen.getAllByTestId('table-band').map((band) => band.firstElementChild as HTMLElement);
    expect(site.className).toContain('pl-6');
    expect(line.className).toContain('pl-10');
    expect(line.getAttribute('colspan')).toBe('2');
  });

  it('keeps the bands when the table folds into cards', () => {
    render(<DataTable columns={columns} data={[]} groups={groups} keyFn={(row) => row.id} forceCardMode />);
    expect(screen.getAllByTestId('table-band')).toHaveLength(3);
    expect(within(screen.getByRole('group', { name: 'site-1 · line-2' })).getByText('g1')).toBeInTheDocument();
  });
});
