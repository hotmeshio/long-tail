import { screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { renderWithProviders } from '../../../../test/render';
import { ActingIdentityProvider } from '../../../../hooks/useActingIdentity';
import { EscalationDetailPage } from '../EscalationDetailPage';

const state = vi.hoisted(() => {
  const spyMutation = () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(async () => ({})),
    isPending: false,
    isSuccess: false,
    error: null as Error | null,
  });
  return { spyMutation, esc: null as Record<string, unknown> | null, resolve: spyMutation() };
});

vi.mock('../../../../api/escalations', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useEscalation: () => ({ data: state.esc, isLoading: false, refetch: () => {}, isFetching: false }),
  useEscalations: () => ({ data: { escalations: [], total: 0 }, isSuccess: true }),
  useClaimEscalation: () => state.spyMutation(),
  useResolveEscalation: () => state.resolve,
  useEscalateToRole: () => state.spyMutation(),
  useCancelEscalation: () => state.spyMutation(),
}));
vi.mock('../../../../api/roles', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useEscalationTargets: () => ({ data: { targets: [] } }),
}));
vi.mock('../../../../api/workflows', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkflowConfigs: () => ({ data: [] }),
}));
vi.mock('../../../../api/settings', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSettings: () => ({ data: undefined }),
}));
vi.mock('../../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { userId: 'resolver-1' }, isSuperAdmin: false, hasRoleType: () => false }) }));
vi.mock('../../../../hooks/useAccess', () => ({ useAccess: () => ({ isBuilder: false }) }));
vi.mock('../../../../hooks/useEventHooks', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useEscalationDetailEvents: () => {},
}));
vi.mock('../../../../components/escalation/EscalationSidePanel', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  EscalationSidePanel: () => null,
}));

const ESC_ID = 'esc-done';

// The submit guard's auto-resolve submits the form without a click, so the
// hand-off runs as it does after a real submit.
function makeEscalation(done: string, next: string) {
  return {
    id: ESC_ID,
    type: 'walk', subtype: 'parent', description: 'Close the walk',
    status: 'pending', priority: 2, role: 'walker',
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
    envelope: '{}', metadata: { next },
    form_schema: {
      'x-lt-transition-done': done,
      'x-lt-submit-guard': { query: { role: 'child', assigned: 'me' }, message: 'pending', autoResolveWhenEmpty: true },
      properties: { done: { type: 'boolean', title: 'Done', default: true } },
    },
    escalation_payload: null, resolver_payload: null,
    task_id: null, origin_id: null, parent_id: null,
    workflow_id: null, task_queue: null, workflow_type: 'walk',
    assigned_to: 'resolver-1',
    assigned_until: new Date(Date.now() + 3_600_000).toISOString(),
    resolved_at: null, claimed_at: null, trace_id: null, span_id: null,
  };
}

function renderPage() {
  const router = createMemoryRouter(
    [
      { path: '/escalations/detail/:id', element: <EscalationDetailPage /> },
      { path: '/escalations/available', element: <p>Available list</p> },
      { path: '/previous', element: <p>Previous page</p> },
    ],
    { initialEntries: ['/previous', `/escalations/detail/${ESC_ID}`], initialIndex: 1 },
  );
  renderWithProviders(<ActingIdentityProvider><RouterProvider router={router} /></ActingIdentityProvider>);
}

describe('EscalationDetailPage x-lt-transition-done destination', () => {
  const original = window.location;
  let assign: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    state.resolve = state.spyMutation();
    assign = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...original, assign }, writable: true });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', { value: original, writable: true });
  });

  it('navigates in-app to a declared path', async () => {
    state.esc = makeEscalation('/escalations/available', '');
    renderPage();
    expect(await screen.findByText('Available list')).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it('leaves for a declared https address', async () => {
    state.esc = makeEscalation('{{metadata.next}}', 'https://worklist.example.com/q?a=1');
    renderPage();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://worklist.example.com/q?a=1'));
  });

  it('returns to the previous page when the destination resolves to a script URL', async () => {
    state.esc = makeEscalation('{{metadata.next}}', 'javascript:alert(document.cookie)');
    renderPage();
    expect(await screen.findByText('Previous page')).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it('returns to the previous page for a declared data URL', async () => {
    state.esc = makeEscalation('data:text/html,<script>alert(1)</script>', '');
    renderPage();
    expect(await screen.findByText('Previous page')).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });
});
