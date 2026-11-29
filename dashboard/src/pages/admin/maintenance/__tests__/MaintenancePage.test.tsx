import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { OVERVIEW, POLICY, SESSION } from '../retention/__tests__/fixtures';

let overview = OVERVIEW;
const overviewApps: Array<string | null> = [];

vi.mock('../../../../api/retention', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRetentionPolicy: () => ({ data: POLICY, isLoading: false, error: null }),
  useRetentionOverview: (appId: string | null) => {
    overviewApps.push(appId);
    return { data: overview };
  },
  useRetentionEvents: () => undefined,
}));
vi.mock('../retention/cleanup/CleanupWizard', () => ({ CleanupWizard: () => <div>Cleanup wizard</div> }));
vi.mock('../retention/history/HistorySection', () => ({ HistorySection: () => <div>History list</div> }));
vi.mock('../retention/schedules/SchedulesSection', () => ({ SchedulesSection: () => <div>Schedules list</div> }));

import { MaintenancePage } from '../MaintenancePage';

function Search() {
  return <span data-testid="search">{useLocation().search}</span>;
}

function renderPage(entry = '/admin/maintenance') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <MaintenancePage />
      <Search />
    </MemoryRouter>,
  );
}

describe('MaintenancePage', () => {
  beforeEach(() => {
    overview = OVERVIEW;
  });

  it('renders the header and the retention hub, with no legacy screens', () => {
    renderPage();
    expect(screen.getByText('DB Maintenance')).toBeInTheDocument();
    expect(screen.queryByText('Prune Now')).not.toBeInTheDocument();
    expect(screen.queryByText('Schedule')).not.toBeInTheDocument();
    expect(screen.getByText('Cleanup wizard')).toBeInTheDocument();
  });

  it('keeps the overview in view: sizes, oldest rows, session and schedules', () => {
    renderPage();
    expect(screen.getByRole('region', { name: 'Table overview' })).toBeInTheDocument();
    expect(screen.getByText(/325K attributes/)).toBeInTheDocument();
    expect(screen.getByText(/Idle/)).toBeInTheDocument();
    expect(screen.getByText('1 of 1 schedules on')).toBeInTheDocument();
  });

  it('switches sections through the URL', () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: /History/ }));
    expect(screen.getByText('History list')).toBeInTheDocument();
    expect(screen.getByTestId('search')).toHaveTextContent('section=history');
    fireEvent.click(screen.getByRole('tab', { name: /Schedules/ }));
    expect(screen.getByText('Schedules list')).toBeInTheDocument();
  });

  it('puts the app picker before the overview it controls', () => {
    renderPage();
    const picker = screen.getByLabelText('App schema');
    const overviewRegion = screen.getByRole('region', { name: 'Table overview' });
    expect(picker.compareDocumentPosition(overviewRegion) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(picker).toHaveValue(POLICY.defaultAppId);
  });

  it('switches the app through the URL and reads that app', () => {
    renderPage();
    const other = POLICY.apps.find((a) => a.schema !== POLICY.defaultAppId)!.schema;
    fireEvent.change(screen.getByLabelText('App schema'), { target: { value: other } });
    expect(screen.getByTestId('search')).toHaveTextContent(`app=${other}`);
    expect(overviewApps[overviewApps.length - 1]).toBe(other);
  });

  it('falls back to the default app for an unknown app in the URL', () => {
    renderPage('/admin/maintenance?app=nope');
    expect(screen.getByLabelText('App schema')).toHaveValue(POLICY.defaultAppId);
  });

  it('lands on the section named in the URL', () => {
    renderPage('/admin/maintenance?section=schedules');
    expect(screen.getByText('Schedules list')).toBeInTheDocument();
  });

  it('links the live session in the overview back to the cleanup view', () => {
    overview = { ...OVERVIEW, active: SESSION };
    renderPage('/admin/maintenance?section=history');
    fireEvent.click(screen.getByRole('button', { name: /50% running/ }));
    expect(screen.getByTestId('search')).toHaveTextContent('section=cleanup');
  });
});
