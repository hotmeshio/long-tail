import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NatsLTEvent } from '../../lib/nats/types';
import { COMPLETED_SESSION, OVERVIEW, SESSION } from '../../pages/admin/maintenance/retention/__tests__/fixtures';

let handler: ((event: NatsLTEvent) => void) | null = null;
const request = vi.fn();

vi.mock('../../hooks/useEventContext', () => ({
  useEventSubscription: (_pattern: string, h: (event: NatsLTEvent) => void) => { handler = h; },
}));
vi.mock('../../lib/realtime-refresh', () => ({
  getInvalidationScheduler: () => ({ request, dispose: vi.fn() }),
}));

import { RETENTION_QUERY_KEYS, useRetentionEvents, withActiveSession } from '../retention';

function setup() {
  const qc = new QueryClient();
  qc.setQueryData(RETENTION_QUERY_KEYS.overview('durable'), { ...OVERVIEW, active: null });
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  renderHook(() => useRetentionEvents(), { wrapper });
  return { qc, invalidate };
}

const sessionEvent = (session = SESSION, verb = 'progress'): NatsLTEvent =>
  ({ type: `system.maintenance.retention.session.${session.id}.${verb}`, data: session }) as unknown as NatsLTEvent;

describe('useRetentionEvents', () => {
  beforeEach(() => {
    request.mockClear();
    handler = null;
  });

  it('paints a session event into the session query and the overview, with no direct refetch', () => {
    const { qc, invalidate } = setup();
    handler!(sessionEvent());
    expect(qc.getQueryData(RETENTION_QUERY_KEYS.session(SESSION.id))).toEqual({ session: SESSION });
    expect(qc.getQueryData<typeof OVERVIEW>(RETENTION_QUERY_KEYS.overview('durable'))?.active).toEqual(SESSION);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('sends the lists through the LIST tier and the overview through SUMMARY', () => {
    setup();
    handler!(sessionEvent());
    expect(request).toHaveBeenCalledWith('LIST', [RETENTION_QUERY_KEYS.sessions]);
    expect(request).toHaveBeenCalledWith('SUMMARY', [['retention', 'overview']]);
  });

  it('adds the schedules list for a schedule event', () => {
    setup();
    handler!({ type: 'system.maintenance.retention.schedule.s1.updated', data: {} } as unknown as NatsLTEvent);
    expect(request).toHaveBeenCalledWith('LIST', [RETENTION_QUERY_KEYS.sessions, RETENTION_QUERY_KEYS.schedules]);
  });
});

describe('withActiveSession', () => {
  it('shows an active session and clears it once that session ends', () => {
    const live = withActiveSession({ ...OVERVIEW, active: null }, SESSION);
    expect(live?.active).toEqual(SESSION);
    const ended = withActiveSession(live, { ...COMPLETED_SESSION, id: SESSION.id });
    expect(ended?.active).toBeNull();
  });

  it('leaves another session in place when an unrelated one ends', () => {
    const overview = { ...OVERVIEW, active: SESSION };
    expect(withActiveSession(overview, { ...COMPLETED_SESSION, id: 'other' })?.active).toEqual(SESSION);
  });
});
