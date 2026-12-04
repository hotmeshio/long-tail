import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('../../../api/client', async (io) => ({
  ...(await io<typeof import('../../../api/client')>()),
  apiFetch: mocks.apiFetch,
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

/** The index answers the machine path; the fleets list answers the lines path. */
function serve(index: unknown) {
  mocks.apiFetch.mockImplementation((path?: string) => {
    if (String(path).startsWith('/machines/machines')) return Promise.resolve(index);
    return Promise.resolve({ lines: [{ siteId: 'shop', lineId: 'printers', machines: [{ machineId: 'p1', process: 'print' }] }] });
  });
}

beforeEach(() => {
  mocks.apiFetch.mockReset();
});

describe('MachinesPage', () => {
  it('lists machines under their fleet with state, condition and work', async () => {
    const busy = machine('p2', { state: 'printing', job: 'ORD-9', health: { ...machine('p2').health, working: 1, alarms: 1, attention: true } });
    serve(machineIndex([machine('p1', { state: 'idling' }), busy], { printing: 1, idling: 1 }));
    render(<MachinesPage />, { wrapper });
    const group = await screen.findByRole('region', { name: 'shop · printers' });
    const row = within(group).getByText('p2').closest('tr')!;
    expect(within(row).getByText('printing')).toBeInTheDocument();
    expect(within(row).getByText('1 alarm')).toHaveClass('text-status-warning');
    expect(within(row).getByText('ORD-9')).toBeInTheDocument();
    expect(within(group).getByText('1 needs attention')).toBeInTheDocument();
    expect(mocks.apiFetch).toHaveBeenCalledWith(expect.stringContaining('/machines/machines?sort=fleet&limit=100&offset=0'));
  });

  it('filters by a state from the count strip', async () => {
    serve(machineIndex([machine('p1', { state: 'idling' })], { idling: 1, printing: 3 }));
    render(<MachinesPage />, { wrapper });
    const strip = await screen.findByRole('group', { name: 'Machines by state' });
    fireEvent.click(within(strip).getByRole('button', { name: /printing/ }));
    await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith(expect.stringContaining('state=printing')));
  });

  it('tells a deployment with no fleets apart from a filter that matches nothing', async () => {
    mocks.apiFetch.mockImplementation(() => Promise.reject(new ApiError('no fleets', 404, {})));
    render(<MachinesPage />, { wrapper });
    expect(await screen.findByText('Machines appear here once a fleet is declared.')).toBeInTheDocument();
  });
});
