import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  invalidate: vi.fn(),
  tier: '' as string,
  patterns: [] as string[],
  onEvent: (() => {}) as () => void,
}));

vi.mock('../../../api/client', async (io) => ({
  ...(await io<typeof import('../../../api/client')>()),
  apiFetch: mocks.apiFetch,
}));

vi.mock('../../../hooks/useEventHooks', () => ({
  useThrottledInvalidation: (tier: string) => {
    mocks.tier = tier;
    return mocks.invalidate;
  },
}));

vi.mock('../../../hooks/useEventContext', () => ({
  useEventSubscriptions: (patterns: string[], cb: () => void) => {
    mocks.patterns = patterns;
    mocks.onEvent = cb;
  },
}));

import { BrokersPage } from '../BrokersPage';
import { BROKERS_QUERY_KEY, brokerPattern } from '../../../api/brokers';
import { broker } from './fixtures';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/brokers']}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  mocks.apiFetch.mockReset();
  mocks.invalidate.mockReset();
});

describe('BrokersPage', () => {
  it('lists each broker with its state, queues, counts and condition', async () => {
    mocks.apiFetch.mockResolvedValue({
      brokers: [
        broker('printer', { state: 'running', counts: { matched: 2 } }),
        broker('gantry', { state: 'backing-off', roles: ['gantry-moves'], consecutive_failures: 2, last_error: 'upstream timed out' }),
      ],
    });
    render(<BrokersPage />, { wrapper });
    const printer = (await screen.findByText('printer')).closest('tr')!;
    expect(within(printer).getByText('running')).toBeInTheDocument();
    expect(within(printer).getByText('matched 2')).toBeInTheDocument();
    expect(within(printer).getByText('print-demand').closest('a')).toHaveAttribute('href', '/escalations/available?role=print-demand');
    const gantry = screen.getByText('gantry').closest('tr')!;
    expect(within(gantry).getByText('backing-off')).toHaveClass('text-status-warning');
    expect(within(gantry).getByText('2 failed passes · upstream timed out')).toBeInTheDocument();
    expect(mocks.apiFetch).toHaveBeenCalledWith('/brokers');
  });

  it('summarizes the count, the brokers backing off and the holder', async () => {
    mocks.apiFetch.mockResolvedValue({ brokers: [broker('a'), broker('b', { state: 'backing-off' })] });
    render(<BrokersPage />, { wrapper });
    const summary = await screen.findByTestId('broker-summary');
    expect(within(summary).getByText('2 brokers')).toBeInTheDocument();
    expect(within(summary).getByText('1 backing off')).toBeInTheDocument();
    expect(within(summary).getByText('app-1')).toBeInTheDocument();
  });

  it('shows the empty message before any broker reports', async () => {
    mocks.apiFetch.mockResolvedValue({ brokers: [] });
    render(<BrokersPage />, { wrapper });
    expect(await screen.findByText(/Brokers appear here/)).toBeInTheDocument();
    expect(screen.queryByTestId('broker-summary')).not.toBeInTheDocument();
  });

  it('shows the error the list call returned', async () => {
    mocks.apiFetch.mockRejectedValue(new Error('Forbidden'));
    render(<BrokersPage />, { wrapper });
    expect(await screen.findByText('Forbidden')).toBeInTheDocument();
  });

  it('refreshes on broker events through the summary-tier throttle', async () => {
    mocks.apiFetch.mockResolvedValue({ brokers: [broker('a')] });
    render(<BrokersPage />, { wrapper });
    await screen.findByText('a');
    expect(mocks.tier).toBe('SUMMARY');
    expect(mocks.patterns).toEqual([brokerPattern()]);
    expect(mocks.invalidate).not.toHaveBeenCalled();
    act(() => mocks.onEvent());
    expect(mocks.invalidate).toHaveBeenCalledWith([[BROKERS_QUERY_KEY]]);
    expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
  });
});
