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

function wrapperAt(url: string) {
  return function Wrapper({ children }: { children: ReactNode }) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return (
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
      </QueryClientProvider>
    );
  };
}
const wrapper = wrapperAt('/machines');
const byFleet = wrapperAt('/machines?sort=fleet');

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
  it('opens as one flat list, None first among the groupings and Group first in the bar, with the fleet as a column', async () => {
    serve(machineIndex([machine('p1', { state: 'idling', tags: { site: 'shop', line: 'line-1', process: 'print' } })], { idling: 1 }));
    render(<MachinesPage />, { wrapper });
    const row = (await screen.findByText('p1')).closest('tr')!;
    expect(lastQuery()).toContain('sort=attention');
    expect(screen.queryByTestId('table-band')).not.toBeInTheDocument();
    const group = screen.getByDisplayValue('None') as HTMLSelectElement;
    expect(group.options[0].textContent).toBe('None');
    const fields = Array.from(document.querySelectorAll('select, input'));
    expect(fields.indexOf(group)).toBeLessThan(fields.indexOf(screen.getByPlaceholderText('machine, address, any tag')));
    expect(screen.getByRole('columnheader', { name: 'Fleet' })).toBeInTheDocument();
    expect(within(row).getByTitle('Filter by site = shop')).toBeInTheDocument();
  });

  it('shows a fourth tag itself rather than a link to one more', async () => {
    serve(machineIndex([machine('g1', { tags: { site: 'shop', line: 'line-1', process: 'move', plateType: 'pei' } })], {}));
    render(<MachinesPage />, { wrapper });
    const row = (await screen.findByText('g1')).closest('tr')!;
    expect(within(row).getByTitle('Filter by plateType = pei')).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
  });

  it('bands by site when grouped by site', async () => {
    serve(machineIndex([machine('p1', { state: 'idling', tags: { site: 'shop', line: 'line-1', process: 'print' } })], { idling: 1 }));
    render(<MachinesPage />, { wrapper });
    await screen.findByText('p1');
    fireEvent.change(screen.getByDisplayValue('None'), { target: { value: 'site' } });
    const band = await screen.findByRole('rowgroup', { name: 'shop' });
    expect(lastQuery()).toContain('sort=site');
    const row = within(band).getByText('p1').closest('tr')!;
    expect(within(row).queryByTitle('Filter by site = shop')).not.toBeInTheDocument();
  });

  it('draws fleet bands, each machine with its state, health, tags and the ways to open it', async () => {
    const busy = machine('p2', { state: 'printing', line: 'line-2', tags: { site: 'shop', line: 'line-2', process: 'print', model: 'P1S' }, health: { ...machine('p2').health, alarms: 1, attention: true } });
    serve(machineIndex([machine('p1', { state: 'idling' }), busy], { printing: 1, idling: 1 }));
    render(<MachinesPage />, { wrapper: byFleet });
    const band = await screen.findByRole('rowgroup', { name: 'shop | line-2 | printers' });
    expect(screen.getByRole('rowgroup', { name: 'shop | printers' })).toBeInTheDocument();
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(screen.queryByRole('columnheader', { name: 'Fleet' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Condition' })).not.toBeInTheDocument();
    const row = within(band).getByText('p2').closest('tr')!;
    expect(row.className).toContain('bg-status-warning/10');
    expect(within(row).getByText('printing')).toBeInTheDocument();
    expect(within(row).getByText('1 alarm')).toHaveClass('text-status-warning');
    expect(within(row).getByTitle('Filter by model = P1S')).toBeInTheDocument();
    expect(within(row).queryByTitle('Filter by site = shop')).not.toBeInTheDocument();
    expect(within(row).queryByTitle('Filter by line = line-2')).not.toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Open fleet printers' })).toHaveAttribute('href', '/fleets/shop/printers');
    expect(within(row).getByRole('link', { name: 'Open machine p2' })).toHaveAttribute('href', '/machines/shop/printers/p2');
    expect(row.querySelector('td')!.className).toContain('pl-10');
    expect(lastQuery()).toContain('sort=fleet');
  });

  it("titles each fleet band site, line, fleet, with its machine count", async () => {
    serve(machineIndex([machine('p1', { line: 'line-1' }), machine('p2', { line: 'line-1' }), machine('p3', { line: 'line-2' })], {}));
    render(<MachinesPage />, { wrapper: byFleet });
    const band = await screen.findByRole('rowgroup', { name: 'shop | line-1 | printers' });
    const heading = within(band).getByTestId('machine-group');
    expect(heading).toHaveTextContent('2 machines');
    expect(heading).not.toHaveTextContent('governed');
    expect(screen.getByRole('rowgroup', { name: 'shop | line-2 | printers' })).toHaveTextContent('1 machine');
  });

  it('filters by any combination of tags, added from the picker or a row, each removable', async () => {
    serve(machineIndex([machine('p1', { state: 'idling', tags: { site: 'shop', line: 'line-1', process: 'print' } })], { idling: 1 }));
    render(<MachinesPage />, { wrapper });
    await screen.findByText('p1');
    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'model' } });
    fireEvent.change(screen.getByLabelText('Tag value'), { target: { value: 'P1S' } });
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    await waitFor(() => expect(decodeURIComponent(lastQuery())).toContain('tags={"model":"P1S"}'));
    fireEvent.click(screen.getByTitle('Filter by process = print'));
    await waitFor(() => expect(decodeURIComponent(lastQuery())).toContain('tags={"model":"P1S","process":"print"}'));
    const chips = screen.getByRole('group', { name: 'Tag filters' });
    fireEvent.click(within(chips).getByRole('button', { name: 'Remove model = P1S' }));
    await waitFor(() => expect(decodeURIComponent(lastQuery())).toContain('tags={"process":"print"}'));
  });

  it('shows three tags and opens the cell into every tag as a two-column list, each still a filter', async () => {
    const tags = { site: 'shop', line: 'line-1', process: 'print', model: 'P1S', nozzle: '0.4', filament: 'PLA', position: '1' };
    serve(machineIndex([machine('p1', { state: 'idling', tags })], { idling: 1 }));
    render(<MachinesPage />, { wrapper });
    const row = (await screen.findByText('p1')).closest('tr')!;
    expect(within(row).queryByTitle('Filter by nozzle = 0.4')).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: "Show all 7 of p1's tags" }));
    const sheet = within(row).getByTestId('machine-tags');
    expect(within(sheet).getAllByRole('button')).toHaveLength(7);
    expect(screen.queryByTestId('row-expansion')).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByTitle('Filter by position = 1'));
    await waitFor(() => expect(decodeURIComponent(lastQuery())).toContain('tags={"position":"1"}'));
    fireEvent.click(within(row).getByRole('button', { name: "Hide p1's tags" }));
    expect(screen.queryByTestId('machine-tags')).not.toBeInTheDocument();
  });

  it('offers Add fleet to administrators only', async () => {
    serve(machineIndex([machine('p1')], {}));
    const { unmount } = render(<MachinesPage />, { wrapper });
    fireEvent.click(await screen.findByRole('button', { name: 'Add fleet' }));
    expect(mocks.setPanel).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ key: 'line-declare' }));
    unmount();
    mocks.access.canAdminister = false;
    render(<MachinesPage />, { wrapper });
    await screen.findByText('p1');
    expect(screen.queryByRole('button', { name: 'Add fleet' })).not.toBeInTheDocument();
  });

  it('filters by a state from the count strip', async () => {
    serve(machineIndex([machine('p1', { state: 'idling' })], { idling: 1, printing: 3 }));
    render(<MachinesPage />, { wrapper });
    const strip = await screen.findByRole('group', { name: 'Machines by state' });
    fireEvent.click(within(strip).getByRole('button', { name: /printing/ }));
    await waitFor(() => expect(lastQuery()).toContain('state=printing'));
  });

  it('filters to the machines that need attention from the same strip', async () => {
    const hot = machine('p2', { health: { ...machine('p2').health, alarms: 1, attention: true } });
    serve(machineIndex([machine('p1', { state: 'idling' }), hot], { idling: 1 }));
    render(<MachinesPage />, { wrapper });
    const strip = await screen.findByRole('group', { name: 'Machines by state' });
    const chip = within(strip).getByRole('button', { name: /needs attention/ });
    expect(chip).toHaveTextContent('1');
    expect(screen.queryByRole('button', { name: 'Needs attention' })).not.toBeInTheDocument();
    fireEvent.click(chip);
    await waitFor(() => expect(lastQuery()).toContain('attention=true'));
    expect(within(strip).getByRole('button', { name: /needs attention/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('tells a deployment with no fleets apart from a filter that matches nothing', async () => {
    mocks.apiFetch.mockImplementation(() => Promise.reject(new ApiError('no fleets', 404, {})));
    render(<MachinesPage />, { wrapper });
    expect(await screen.findByText('Machines appear here once a fleet is added.')).toBeInTheDocument();
  });
});
