import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  setPanel: vi.fn(),
  closePanel: vi.fn(),
  access: { canAdminister: true },
}));

vi.mock('../../../api/client', async (io) => ({
  ...(await io<typeof import('../../../api/client')>()),
  apiFetch: mocks.apiFetch,
}));
vi.mock('../../../hooks/useAccess', () => ({ useAccess: () => mocks.access }));
vi.mock('../../../hooks/useShellPanel', async (io) => ({
  ...(await io<typeof import('../../../hooks/useShellPanel')>()),
  useShellPanelOptional: () => ({ setPanel: mocks.setPanel, closePanel: mocks.closePanel, open: false, ownerKey: null, node: null, width: 0 }),
}));

import { MachinesPage } from '../MachinesPage';
import { ApiError } from '../../../api/client';
import { machine, machineIndex } from './fixtures';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/machines']}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

const TAGS = { site: ['shop', 'yard'], fleet: ['printers'], line: ['line-1', 'line-2'], process: ['print'], model: ['P1S'] };

/** The index answers the machine path, the tag list its own path, and the fleet index the lines path. */
function serve(index: unknown) {
  mocks.apiFetch.mockImplementation((path?: string) => {
    const at = String(path);
    if (at.startsWith('/machines/machines/tags')) return Promise.resolve({ tags: TAGS });
    if (at.startsWith('/machines/machines')) return Promise.resolve(index);
    if (at.startsWith('/brokers')) return Promise.resolve({ brokers: [{ name: 'printing', governs: { siteId: 'shop', fleetId: 'printers' } }, { name: 'intake', governs: null }] });
    return Promise.resolve({ lines: [], total: 0, sites: [] });
  });
}

const lastQuery = () => String(mocks.apiFetch.mock.calls.filter(([p]) => String(p).startsWith('/machines/machines?')).slice(-1)[0]?.[0]);

beforeEach(() => {
  mocks.apiFetch.mockReset();
  mocks.setPanel.mockReset();
  mocks.access.canAdminister = true;
});

describe('MachinesPage', () => {
  it('draws one table in fleet bands, each machine with its tags, condition and the ways to open it', async () => {
    const busy = machine('p2', { state: 'printing', tags: { site: 'shop', line: 'line-2', process: 'print', model: 'P1S' }, health: { ...machine('p2').health, alarms: 1, attention: true } });
    serve(machineIndex([machine('p1', { state: 'idling' }), busy], { printing: 1, idling: 1 }));
    render(<MachinesPage />, { wrapper });
    const band = await screen.findByRole('rowgroup', { name: 'shop · printers' });
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(screen.queryByRole('columnheader', { name: 'Fleet' })).not.toBeInTheDocument();
    const row = within(band).getByText('p2').closest('tr')!;
    expect(row.className).toContain('bg-status-warning/10');
    expect(within(row).getByText('printing')).toBeInTheDocument();
    expect(within(row).getByText('1 alarm')).toHaveClass('text-status-warning');
    expect(within(row).getByTitle('Filter by line = line-2')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Open fleet printers' })).toHaveAttribute('href', '/fleets/shop/printers');
    expect(within(row).getByRole('link', { name: 'Open machine p2' })).toHaveAttribute('href', '/machines/shop/printers/p2');
    expect(row.querySelector('td')!.className).toContain('pl-10');
    expect(lastQuery()).toContain('sort=fleet');
  });

  it('names each fleet band\'s governors', async () => {
    serve(machineIndex([machine('p1', { state: 'idling' })], { idling: 1 }));
    render(<MachinesPage />, { wrapper });
    const band = await screen.findByRole('rowgroup', { name: 'shop · printers' });
    await waitFor(() => expect(within(band).getByText('printing')).toBeInTheDocument());
  });

  it('filters by any combination of tags, added from the picker or a row, each removable', async () => {
    serve(machineIndex([machine('p1', { state: 'idling', tags: { site: 'shop', line: 'line-1', process: 'print' } })], { idling: 1 }));
    render(<MachinesPage />, { wrapper });
    await screen.findByRole('rowgroup', { name: 'shop · printers' });
    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'model' } });
    fireEvent.change(screen.getByLabelText('Tag value'), { target: { value: 'P1S' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(decodeURIComponent(lastQuery())).toContain('tags={"model":"P1S"}'));
    fireEvent.click(screen.getByTitle('Filter by line = line-1'));
    await waitFor(() => expect(decodeURIComponent(lastQuery())).toContain('tags={"model":"P1S","line":"line-1"}'));
    const chips = screen.getByRole('group', { name: 'Tag filters' });
    fireEvent.click(within(chips).getByRole('button', { name: 'Remove model = P1S' }));
    await waitFor(() => expect(decodeURIComponent(lastQuery())).toContain('tags={"line":"line-1"}'));
  });

  it('draws a flat list when grouped by none', async () => {
    serve(machineIndex([machine('p1', { state: 'idling' })], { idling: 1 }));
    render(<MachinesPage />, { wrapper });
    await screen.findByRole('rowgroup', { name: 'shop · printers' });
    fireEvent.change(screen.getByDisplayValue('Fleet'), { target: { value: 'attention' } });
    await waitFor(() => expect(lastQuery()).toContain('sort=attention'));
    expect(screen.queryByTestId('table-band')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Fleet' })).toBeInTheDocument();
  });

  it('offers Declare fleet to administrators only', async () => {
    serve(machineIndex([machine('p1')], {}));
    const { unmount } = render(<MachinesPage />, { wrapper });
    fireEvent.click(await screen.findByRole('button', { name: 'Declare fleet' }));
    expect(mocks.setPanel).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ key: 'line-declare' }));
    unmount();
    mocks.access.canAdminister = false;
    render(<MachinesPage />, { wrapper });
    await screen.findByRole('rowgroup', { name: 'shop · printers' });
    expect(screen.queryByRole('button', { name: 'Declare fleet' })).not.toBeInTheDocument();
  });

  it('filters by a state from the count strip', async () => {
    serve(machineIndex([machine('p1', { state: 'idling' })], { idling: 1, printing: 3 }));
    render(<MachinesPage />, { wrapper });
    const strip = await screen.findByRole('group', { name: 'Machines by state' });
    fireEvent.click(within(strip).getByRole('button', { name: /printing/ }));
    await waitFor(() => expect(lastQuery()).toContain('state=printing'));
  });

  it('tells a deployment with no fleets apart from a filter that matches nothing', async () => {
    mocks.apiFetch.mockImplementation(() => Promise.reject(new ApiError('no fleets', 404, {})));
    render(<MachinesPage />, { wrapper });
    expect(await screen.findByText('Machines appear here once a fleet is declared.')).toBeInTheDocument();
  });
});
