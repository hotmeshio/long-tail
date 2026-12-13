import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CLAIM, TOOLS } from './invoke-test-data';

vi.mock('../../../../api/workflows', () => ({
  useInvocableWorkflows: () => ({ data: [TOOLS, CLAIM], isLoading: false }),
  useCronStatus: () => ({ data: [] }),
  useInvokeWorkflow: () => ({ mutateAsync: vi.fn(), isPending: false, isSuccess: false, error: null, reset: vi.fn() }),
  useWorkflowLookups: () => ({ data: undefined }),
  foldWorkflowLookups: () => ({}),
}));
vi.mock('../../../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { username: 'testuser' }, isSuperAdmin: false, hasRoleType: () => false }),
}));
vi.mock('../../../../hooks/useAccess', () => ({ useAccess: () => ({ realIsBuilder: false }) }));
vi.mock('../../../../api/bots', () => ({ useBots: () => ({ data: { bots: [] } }) }));
vi.mock('../../../../hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('../../../../hooks/useShellPanel', () => ({
  useShellPanelOptional: () => ({ open: false, ownerKey: null, setPanel: vi.fn(), closePanel: vi.fn() }),
}));

import { StartWorkflowPage } from '../StartWorkflowPage';
import { invokeUrl } from '../../../../lib/invoke-url';

function renderAt(url: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/workflows/durable/invoke', element: <StartWorkflowPage /> }], { initialEntries: [url] });
  render(<QueryClientProvider client={qc}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
}

describe('StartWorkflowPage: opened with ?input=', () => {
  it('starts the form at the values given, through each field\'s binding, ignoring keys no field takes', () => {
    renderAt(invokeUrl('fleetTools', { printer: { serialNumber: 'SN-9' }, siteId: 'site-1' }));
    expect(screen.getByDisplayValue('SN-9')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('site-1')).not.toBeInTheDocument();
  });

  it('drops the values when another workflow is chosen', () => {
    const router = renderAt(invokeUrl('fleetTools', { printer: { serialNumber: 'SN-9' } }));
    fireEvent.click(screen.getByRole('button', { name: /Process Claim/ }));
    expect(router.state.location.search).toBe('?type=processClaim');
  });

  it('opens on an empty form when the values are not a JSON object', () => {
    renderAt('/workflows/durable/invoke?type=fleetTools&input=%5B1%5D');
    expect(screen.getByTestId('invoke-form')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('SN-9')).not.toBeInTheDocument();
  });
});
