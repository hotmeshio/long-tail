import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { EventContext } from '../../../hooks/useEventContext';
import type { MachineIndexRow } from '../../../api/machine-index';
import { machine } from './fixtures';

const mocks = vi.hoisted(() => ({
  machine: { data: undefined as MachineIndexRow | null | undefined, isLoading: false },
  now: { data: { escalations: [] as any[], total: 0, limit: 50, offset: 0 } },
  history: { data: { escalations: [] as any[], total: 0, limit: 25, offset: 0 } },
  historyParams: [] as Array<Record<string, unknown>>,
  access: { isBuilder: false, isOps: true, canBulk: true, canAdminister: true },
  setPanel: vi.fn(),
  closePanel: vi.fn(),
  lines: [] as any[],
}));

vi.mock('../../../api/machine-index', async (io) => ({
  ...(await io<typeof import('../../../api/machine-index')>()),
  useMachine: () => mocks.machine,
  useMachineHistory: (_s: string, _f: string, _m: string, params: { status?: string; limit: number }) => {
    if (params.status === 'pending' && params.limit === 50) return mocks.now;
    mocks.historyParams.push(params);
    return mocks.history;
  },
}));
vi.mock('../../../api/machines', async (io) => ({
  ...(await io<typeof import('../../../api/machines')>()),
  useLines: () => ({ data: mocks.lines }),
}));
vi.mock('../../../hooks/useAccess', () => ({ useAccess: () => mocks.access }));
vi.mock('../../../hooks/useShellPanel', async (io) => ({
  ...(await io<typeof import('../../../hooks/useShellPanel')>()),
  useShellPanel: () => ({ setPanel: mocks.setPanel, closePanel: mocks.closePanel, open: false, ownerKey: null, node: null, width: 0 }),
}));

import { MachinePage } from '../MachinePage';

const at = (search = '') => function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <EventContext.Provider value={{ connected: true, subscribe: () => () => {} }}>
        <MemoryRouter initialEntries={[`/machines/shop/printers/p1${search}`]}>
          <Routes>
            <Route path="/machines/:siteId/:fleetId/:machineId" element={children} />
          </Routes>
        </MemoryRouter>
      </EventContext.Provider>
    </QueryClientProvider>
  );
};
const wrapper = at();

const watch = (id: string, subtype: string, status: string, payload: unknown = null) => ({
  id, type: 'machine-watch', subtype, status, description: `p1 ${subtype}`, created_at: '2026-12-04T10:00:00.000Z',
  resolved_at: status === 'resolved' ? '2026-12-04T10:05:00.000Z' : null, resolver_payload: payload ? JSON.stringify(payload) : null,
  metadata: status === 'pending' ? { aggregate: { percent: 40 }, plateId: 'PL-7', watch: { until: { any: [{ on: 'finished' }, { after: '1d' }] } } } : {},
});

beforeEach(() => {
  mocks.setPanel.mockReset();
  mocks.historyParams = [];
  mocks.access.canAdminister = true;
  mocks.lines = [];
  mocks.machine.data = machine('p1', { state: 'printing', attributes: { model: 'X1' }, health: { ...machine('p1').health, watches: 1 } });
  mocks.now.data = { escalations: [watch('w2', 'printing', 'pending')], total: 1, limit: 50, offset: 0 };
  mocks.history.data = {
    escalations: [watch('w2', 'printing', 'pending'), watch('w1', 'idling', 'resolved', { matched: 'is:lastEvent=started|progress', aggregate: { orderRef: 'ORD-1' } })],
    total: 2, limit: 25, offset: 0,
  };
});

describe('MachinePage', () => {
  it('opens on Now: the figures, the twin\'s watch as a story, and what else is open', () => {
    render(<MachinePage />, { wrapper });
    expect(screen.getByRole('heading', { name: 'p1' })).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: 'Machine sections' })).toBeInTheDocument();
    const strip = screen.getByRole('region', { name: 'Machine overview' });
    expect(within(strip).getByText('printing')).toBeInTheDocument();
    expect(within(strip).getByText('model X1')).toBeInTheDocument();
    expect(within(strip).getByText('Jobs · waiting')).toBeInTheDocument();
    const now = screen.getByRole('region', { name: 'Now · 1' });
    expect(within(now).getByText('PL-7')).toBeInTheDocument();
    expect(within(now).getByText('Transitions when any of')).toBeInTheDocument();
    expect(within(now).getByText('a job finishes')).toBeInTheDocument();
    expect(within(now).getByText('on:finished')).toBeInTheDocument();
    expect(within(now).getByText('a day passes')).toBeInTheDocument();
    expect(within(now).getByText('percent').closest('li')).toHaveTextContent('percent is 40');
    expect(within(now).getByText('Open escalations · 0')).toBeInTheDocument();
    expect(screen.queryByText('Send a command')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Command' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /History/ })).not.toBeInTheDocument();
  });

  it('tells a watch whose spec rides the envelope and whose values ride its items', () => {
    const until = { any: [{ on: 'finished' }, { after: '1d' }] };
    mocks.now.data = {
      escalations: [{
        ...watch('w3', 'printing', 'pending'),
        metadata: { plateId: 'PL-8' },
        envelope: JSON.stringify({
          watch: { until },
          accumulate_items: {
            seed: { at: '2026-12-04T10:00:01.000Z', payload: { kind: 'seed', aggregate: { percent: 10 } } },
            'progress:50': { at: '2026-12-04T10:02:00.000Z', payload: { kind: 'progress', aggregate: { percent: 55 } } },
          },
        }),
      }],
      total: 1, limit: 50, offset: 0,
    };
    render(<MachinePage />, { wrapper });
    const now = screen.getByRole('region', { name: 'Now · 1' });
    expect(within(now).getByText('PL-8')).toBeInTheDocument();
    expect(within(now).getByText('a job finishes')).toBeInTheDocument();
    expect(within(now).getByText('percent').closest('li')).toHaveTextContent('percent is 55');
  });

  it('shows the watch JSON on request', () => {
    render(<MachinePage />, { wrapper });
    const now = screen.getByRole('region', { name: 'Now · 1' });
    expect(within(now).queryByText('watch')).not.toBeInTheDocument();
    fireEvent.click(within(now).getByRole('button', { name: 'Spec JSON' }));
    expect(within(now).getByRole('button', { name: 'Hide spec' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(now).getByText('watch')).toBeInTheDocument();
  });

  it('sends a command from its own section, with an example per op and the same request over HTTP', () => {
    mocks.lines = [{ siteId: 'shop', lineId: 'printers', machines: [{ machineId: 'p1', process: 'print', commandOps: ['pause', 'cancel'] }] }];
    mocks.machine.data = machine('p1', { job: 'J-9' });
    render(<MachinePage />, { wrapper });
    expect(screen.queryByRole('region', { name: 'Command' })).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('region', { name: 'Now · 1' })).getByRole('button', { name: 'Send a command' }));
    expect(screen.queryByRole('region', { name: 'Now · 1' })).not.toBeInTheDocument();
    const now = screen.getByRole('region', { name: 'Command' });
    expect(within(now).getByText('Send a command')).toBeInTheDocument();
    expect(within(now).getByText(/as the engineer or technician at the machine/)).toBeInTheDocument();
    expect(within(now).getByText(/signed with your name and kept in History/)).toBeInTheDocument();
    const pills = within(now).getByRole('group', { name: 'Example commands' });
    fireEvent.click(within(pills).getByRole('button', { name: 'cancel' }));
    const request = within(now).getByTestId('command-request');
    expect(request.textContent).toContain('POST /api/machines/lines/shop/printers/machines/p1/commands');
    expect(request.textContent).toContain('"jobId": "J-9"');
    expect(within(now).getByTestId('command-about')).toHaveTextContent('Withdraw a queued job, or stop it if it is running.');
  });

  it('lands on Now when the link asks for Command and the caller cannot send one', () => {
    render(<MachinePage />, { wrapper: at('?section=command') });
    expect(screen.getByRole('region', { name: 'Now · 1' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Command' })).not.toBeInTheDocument();
  });

  it('shows History as rows filtered on the server, each opening its details in the side panel', () => {
    render(<MachinePage />, { wrapper: at('?section=history') });
    const history = screen.getByRole('region', { name: 'History · 2' });
    expect(within(history).getByText('is:lastEvent=started|progress')).toBeInTheDocument();
    expect(within(history).getByText('orderRef ORD-1')).toBeInTheDocument();
    fireEvent.change(within(history).getAllByRole('combobox')[0], { target: { value: 'handoff' } });
    expect(mocks.historyParams[mocks.historyParams.length - 1]).toMatchObject({ type: 'handoff', offset: 0 });
    fireEvent.click(within(history).getAllByRole('button', { name: 'Open details' })[1]);
    expect(mocks.setPanel).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ key: 'machine-record' }));
  });

  it('shows the definition as fields with what each does, beside the JSON as declared', () => {
    render(<MachinePage />, { wrapper: at('?section=definition') });
    const definition = screen.getByRole('region', { name: 'Definition' });
    expect(within(definition).getByText('cycleSec', { selector: 'li > code' })).toBeInTheDocument();
    expect(within(definition).getByText('3600 s')).toBeInTheDocument();
    expect(within(definition).getByText('Seconds one job takes.')).toBeInTheDocument();
    expect(within(definition).getByText('queueDepth', { selector: 'li > code' })).toBeInTheDocument();
    expect(within(definition).getByText('print-file', { selector: 'li > code' })).toBeInTheDocument();
    expect(within(definition).getByText('versions 1')).toBeInTheDocument();
    expect(within(definition).getByText('X1')).toBeInTheDocument();
    expect(within(definition).getByText('As declared')).toBeInTheDocument();
  });

  it('names the escalation a blocked state waits on, beside the hold', () => {
    const at = '2026-12-04T15:42:00.000Z';
    mocks.machine.data = machine('p1', { state: 'unplated', health: { ...machine('p1').health, holds: 1, people: 1, heldFor: 'plate PL-20 waits for the gantry', attention: true } });
    mocks.now.data = {
      escalations: [
        { id: 's1', type: 'machine-service', subtype: 'unplated', role: 'printer-service', status: 'pending', description: 'Service p1: 5 prints since the last service.', created_at: at, workflow_id: 'twin-p1', metadata: { machineId: 'p1', machineState: 'unplated' } },
        { id: 'h1', type: 'machine-hold', subtype: null, role: 'line-print', status: 'pending', description: 'p1 held: plate PL-20 waits for the gantry', created_at: at, metadata: { machineId: 'p1' } },
      ],
      total: 2, limit: 50, offset: 0,
    };
    render(<MachinePage />, { wrapper });
    const strip = screen.getByRole('region', { name: 'Machine overview' });
    expect(within(strip).getByText('Blocked on printer-service')).toBeInTheDocument();
    expect(within(strip).getByText('1 escalation open')).toBeInTheDocument();
    const now = screen.getByRole('region', { name: 'Now · 2' });
    expect(within(now).getByText('Current state')).toBeInTheDocument();
    expect(within(now).getByText(/blocked on/)).toBeInTheDocument();
    expect(within(now).getByText('Service p1: 5 prints since the last service.')).toBeInTheDocument();
    expect(within(now).getByText('Open escalations · 1')).toBeInTheDocument();
    fireEvent.click(within(now).getAllByRole('button', { name: 'Details' })[0]);
    expect(mocks.setPanel).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ key: 'machine-record' }));
  });

  it('names a hold in the condition: the machine takes no work while it stands', () => {
    mocks.machine.data = machine('p1', { state: 'unloading', health: { ...machine('p1').health, holds: 1, heldFor: 'plate PL-7 waits for the gantry', attention: true } });
    render(<MachinePage />, { wrapper });
    const strip = screen.getByRole('region', { name: 'Machine overview' });
    expect(within(strip).getByText('held')).toBeInTheDocument();
    expect(within(strip).getByText('Held: plate PL-7 waits for the gantry')).toBeInTheDocument();
  });

  it('opens the edit panel for those who administer machines', () => {
    render(<MachinePage />, { wrapper });
    fireEvent.click(screen.getByRole('button', { name: 'Edit machine' }));
    expect(mocks.setPanel).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ key: 'machine-edit' }));
  });

  it('offers no edit to others, and says when the fleet has no such machine', () => {
    mocks.access.canAdminister = false;
    const { unmount } = render(<MachinePage />, { wrapper });
    expect(screen.queryByRole('button', { name: 'Edit machine' })).not.toBeInTheDocument();
    unmount();
    mocks.machine.data = null;
    render(<MachinePage />, { wrapper });
    expect(screen.getByText(/has no machine p1/)).toBeInTheDocument();
  });
});
