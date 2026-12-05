import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SidebarProvider } from '../../../hooks/useSidebar';
import { ChoreographySidebar } from '../../../components/layout/ChoreographySidebar';

const mocks = vi.hoisted(() => ({
  settings: { data: undefined as Record<string, unknown> | undefined, isLoading: false },
}));

vi.mock('../../../api/settings', () => ({ useSettings: () => mocks.settings }));

import { RequireBrokers } from '../../../components/layout/RequireBrokers';

function navWrapper({ children }: { children: React.ReactNode }) {
  return (
    <SidebarProvider>
      <MemoryRouter>{children}</MemoryRouter>
    </SidebarProvider>
  );
}

function renderGate() {
  return render(
    <MemoryRouter initialEntries={['/brokers']}>
      <Routes>
        <Route path="/" element={<p>Home</p>} />
        <Route element={<RequireBrokers />}>
          <Route path="/brokers" element={<p>Brokers page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.settings.data = undefined;
  mocks.settings.isLoading = false;
});

describe('Brokers nav entry', () => {
  it('stays absent for ops and builders when the deployment declares no brokers', () => {
    render(<ChoreographySidebar isOps canSeePaceBoard showLines />, { wrapper: navWrapper });
    render(<ChoreographySidebar isBuilder canSeePaceBoard showLines />, { wrapper: navWrapper });
    expect(screen.queryByText('Brokers')).not.toBeInTheDocument();
  });

  it('renders for ops and builders when brokers are declared', () => {
    const { unmount } = render(<ChoreographySidebar isOps showBrokers />, { wrapper: navWrapper });
    expect(screen.getByText('Brokers').closest('a')).toHaveAttribute('href', '/brokers');
    unmount();
    render(<ChoreographySidebar isBuilder showBrokers />, { wrapper: navWrapper });
    expect(screen.getByText('Brokers').closest('a')).toHaveAttribute('href', '/brokers');
  });

  it('stays absent for an operator even when brokers are declared', () => {
    const { container } = render(<ChoreographySidebar showBrokers />, { wrapper: navWrapper });
    expect(container).toBeEmptyDOMElement();
  });
});

describe('RequireBrokers', () => {
  it('sends the visitor home when settings carry no brokers', () => {
    mocks.settings.data = { machines: { declared: 2 } };
    renderGate();
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.queryByText('Brokers page')).not.toBeInTheDocument();
  });

  it('renders the page when brokers are declared', () => {
    mocks.settings.data = { brokers: { declared: 1 } };
    renderGate();
    expect(screen.getByText('Brokers page')).toBeInTheDocument();
  });

  it('renders nothing while settings load', () => {
    mocks.settings.isLoading = true;
    renderGate();
    expect(screen.queryByText('Home')).not.toBeInTheDocument();
    expect(screen.queryByText('Brokers page')).not.toBeInTheDocument();
  });
});
