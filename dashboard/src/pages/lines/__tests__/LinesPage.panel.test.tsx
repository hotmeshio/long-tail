import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

// The declare panel through the real shell panel provider: opening it changes
// the provider's value, and the panel must stay open across that change.

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../../api/client', async (io) => ({ ...(await io<typeof import('../../../api/client')>()), apiFetch: mocks.apiFetch }));
vi.mock('../../../hooks/useAccess', () => ({ useAccess: () => ({ isBuilder: true, isOps: true, canBulk: true, canAdminister: true }) }));

import { LinesPage } from '../LinesPage';
import { ShellPanelProvider, useShellPanel } from '../../../hooks/useShellPanel';

function PanelProbe() {
  const { open, ownerKey } = useShellPanel();
  return <p data-testid="panel">{open ? `open:${ownerKey}` : 'closed'}</p>;
}

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/fleets']}>
        <ShellPanelProvider>
          {children}
          <PanelProbe />
        </ShellPanelProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const fleet = {
  siteId: 'north', lineId: 'line-1', leading: true, source: 'code', version: 1, enabled: true, updatedAt: '2026-12-04T10:00:00.000Z',
  machines: [{ machineId: 'press-01', process: 'bond', role: 'line-bond', address: 'press-01', addressing: 'declared' }],
  health: { machines: 1, offline: 0, quiet: 0, alarms: 0, people: 0, handoff: 0, command: 0, attention: false },
};

describe('Fleets: the declare panel', () => {
  it('stays open after Declare fleet and after a row\'s edit', async () => {
    mocks.apiFetch.mockResolvedValue({ lines: [fleet], total: 1, sites: [{ siteId: 'north', lines: 1, attention: 0 }], limit: 50, offset: 0, declared: true });
    render(<LinesPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('north · line-1')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Declare fleet' }));
    await waitFor(() => expect(screen.getByTestId('panel')).toHaveTextContent('open:line-declare'));
    fireEvent.click(screen.getByRole('button', { name: 'Edit north · line-1' }));
    await waitFor(() => expect(screen.getByTestId('panel')).toHaveTextContent('open:line-declare'));
  });
});
