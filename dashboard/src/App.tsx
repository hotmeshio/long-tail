import { lazy, Suspense } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Navigate, RouterProvider, useParams } from 'react-router-dom';
import { AuthProvider } from './hooks/useAuth';
import { EventTransportProvider } from './hooks/useEventTransport';
import { DEFAULT_REFRESH_POLICY } from './lib/refresh-policy';
import { Shell } from './components/layout/Shell';
import { LoginPage } from './pages/LoginPage';
import { ConnectAnthropicPage } from './pages/ConnectAnthropicPage';
import { OAuthConsentPage } from './pages/OAuthConsentPage';
import { RequireRole } from './components/layout/RequireRole';
import { RequireInvocable } from './components/layout/RequireInvocable';
import { RequireAI } from './components/layout/RequireAI';
import { RequireFeature } from './components/layout/RequireFeature';
import { RequireMachines } from './components/layout/RequireMachines';
import { RequireBrokers } from './components/layout/RequireBrokers';
import { RequireNativeEngine } from './components/layout/RequireNativeEngine';
import { RequireEngineCapability } from './components/layout/RequireEngineCapability';
import { clearStoredCredentials } from './lib/stored-credentials';

// ---------------------------------------------------------------------------
// Lazy-loaded route sections
// ---------------------------------------------------------------------------

// Process pages (all authenticated users)
const ProcessesListPage = lazy(() =>
  import('./pages/processes/ProcessesListPage').then((m) => ({ default: m.ProcessesListPage })),
);
const ProcessDetailPage = lazy(() =>
  import('./pages/processes/ProcessDetailPage').then((m) => ({ default: m.ProcessDetailPage })),
);
// MCP pages (engineer, admin, or superadmin)
const McpOverview = lazy(() =>
  import('./pages/mcp/McpOverview').then((m) => ({ default: m.McpOverview })),
);
// McpToolsPage removed — tools are now inline in the Servers page
const McpRunsPage = lazy(() =>
  import('./pages/mcp/McpRunsPage').then((m) => ({ default: m.McpRunsPage })),
);
const McpRunDetailPage = lazy(() =>
  import('./pages/mcp/McpRunDetailPage').then((m) => ({ default: m.McpRunDetailPage })),
);
const McpQueryPage = lazy(() =>
  import('./pages/mcp/McpQueryPage').then((m) => ({ default: m.McpQueryPage })),
);
const McpQueryDetailPage = lazy(() =>
  import('./pages/mcp/mcp-query-detail/McpQueryDetailPage').then((m) => ({ default: m.McpQueryDetailPage })),
);
// Escalation pages (all authenticated users)
const EscalationsOverview = lazy(() =>
  import('./pages/operator/EscalationsOverview').then((m) => ({ default: m.EscalationsOverview })),
);
const AvailableEscalationsPage = lazy(() =>
  import('./pages/operator/AvailableEscalationsPage').then((m) => ({ default: m.AvailableEscalationsPage })),
);
const OperatorDashboard = lazy(() =>
  import('./pages/operator/OperatorDashboard').then((m) => ({ default: m.OperatorDashboard })),
);
const EscalationDetailPage = lazy(() =>
  import('./pages/operator/escalation-detail').then((m) => ({ default: m.EscalationDetailPage })),
);

// Workflow pages (engineer role)
const WorkflowsOverview = lazy(() =>
  import('./pages/workflows/WorkflowsOverview').then((m) => ({ default: m.WorkflowsOverview })),
);
const StartWorkflowPage = lazy(() =>
  import('./pages/workflows/start').then((m) => ({ default: m.StartWorkflowPage })),
);
const DurableInvokePage = lazy(() =>
  import('./pages/workflows/start').then((m) => ({ default: m.DurableInvokePage })),
);
const DurableExecutionsPage = lazy(() =>
  import('./pages/workflows/WorkflowsDashboard').then((m) => ({
    default: () => m.WorkflowsDashboard({ tier: 'durable' }),
  })),
);
const CertifiedExecutionsPage = lazy(() =>
  import('./pages/workflows/WorkflowsDashboard').then((m) => ({
    default: () => m.WorkflowsDashboard({ tier: 'all' }),
  })),
);
const YamlWorkflowsPage = lazy(() =>
  import('./pages/workflows/YamlWorkflowsPage').then((m) => ({ default: m.YamlWorkflowsPage })),
);
const GraphInvokePage = lazy(() =>
  import('./pages/workflows/GraphInvokePage').then((m) => ({ default: m.GraphInvokePage })),
);
const YamlWorkflowDetailPage = lazy(() =>
  import('./pages/workflows/YamlWorkflowDetailPage').then((m) => ({ default: m.YamlWorkflowDetailPage })),
);
const TasksListPage = lazy(() =>
  import('./pages/workflows/TasksListPage').then((m) => ({ default: m.TasksListPage })),
);
const TaskDetailPage = lazy(() =>
  import('./pages/workflows/TaskDetailPage').then((m) => ({ default: m.TaskDetailPage })),
);
const WorkflowExecutionPage = lazy(() =>
  import('./pages/workflows/WorkflowExecutionPage').then((m) => ({ default: m.WorkflowExecutionPage })),
);

// Admin pages (admin or superadmin)
const AdminDashboard = lazy(() =>
  import('./pages/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard })),
);
const WorkersPage = lazy(() =>
  import('./pages/workflows/workers').then((m) => ({ default: m.WorkersPage })),
);
const WorkflowConfigsPage = lazy(() =>
  import('./pages/workflows/registry').then((m) => ({ default: m.WorkflowConfigsPage })),
);
const WorkflowConfigDetailPage = lazy(() =>
  import('./pages/workflows/registry').then((m) => ({ default: m.WorkflowConfigDetailPage })),
);
const McpServersPage = lazy(() =>
  import('./pages/mcp/servers').then((m) => ({ default: m.McpServersPage })),
);
const McpServerDetailPage = lazy(() =>
  import('./pages/mcp/servers/detail').then((m) => ({ default: m.McpServerDetailPage })),
);
const UsersPage = lazy(() =>
  import('./pages/admin/users').then((m) => ({ default: m.UsersPage })),
);
const RolesPage = lazy(() =>
  import('./pages/admin/roles/RolesPage').then((m) => ({ default: m.RolesPage })),
);
const RoleDetailPage = lazy(() =>
  import('./pages/admin/roles/RoleDetailPage').then((m) => ({ default: m.RoleDetailPage })),
);
const PersonasPage = lazy(() =>
  import('./pages/admin/personas/PersonasPage').then((m) => ({ default: m.PersonasPage })),
);
const PersonaDetailPage = lazy(() =>
  import('./pages/admin/personas/PersonaDetailPage').then((m) => ({ default: m.PersonaDetailPage })),
);
const EscalationSchemaPage = lazy(() =>
  import('./pages/admin/roles/EscalationSchemaPage').then((m) => ({ default: m.EscalationSchemaPage })),
);
const PortalPage = lazy(() =>
  import('./pages/operator/PortalPage').then((m) => ({ default: m.PortalPage })),
);
const EscalationListSchemaPage = lazy(() =>
  import('./pages/admin/roles/EscalationListSchemaPage').then((m) => ({ default: m.EscalationListSchemaPage })),
);
const ScanCodesPage = lazy(() =>
  import('./pages/admin/scan-codes/ScanCodesPage').then((m) => ({ default: m.ScanCodesPage })),
);
const LabelJobsPage = lazy(() =>
  import('./pages/admin/labels/LabelJobsPage').then((m) => ({ default: m.LabelJobsPage })),
);
const ScanSchemeDetailPage = lazy(() =>
  import('./pages/admin/scan-codes/ScanSchemeDetailPage').then((m) => ({ default: m.ScanSchemeDetailPage })),
);
const ScanStationPage = lazy(() =>
  import('./pages/scan/ScanStationPage').then((m) => ({ default: m.ScanStationPage })),
);
const MaintenancePage = lazy(() =>
  import('./pages/admin/maintenance').then((m) => ({ default: m.MaintenancePage })),
);
const OperationsPage = lazy(() =>
  import('./pages/operations/OperationsPage').then((m) => ({ default: m.OperationsPage })),
);
const ControlPlanePage = lazy(() =>
  import('./pages/admin/controlplane').then((m) => ({ default: m.ControlPlanePage })),
);
const StreamMessagesPage = lazy(() =>
  import('./pages/admin/streams').then((m) => ({ default: m.StreamMessagesPage })),
);
// BotsPage is now embedded in the unified Accounts page (UsersPage)
const CredentialsPage = lazy(() =>
  import('./pages/settings/CredentialsPage').then((m) => ({ default: m.CredentialsPage })),
);
const ConnectedAppsPage = lazy(() =>
  import('./pages/settings/ConnectedAppsPage').then((m) => ({ default: m.ConnectedAppsPage })),
);
const FilesPage = lazy(() =>
  import('./pages/files').then((m) => ({ default: m.FilesPage })),
);
const KnowledgePage = lazy(() =>
  import('./pages/knowledge').then((m) => ({ default: m.KnowledgePage })),
);

// Brokers (ops and builder tiers, only when the deployment declares brokers)
const BrokersPage = lazy(() =>
  import('./pages/brokers/BrokersPage').then((m) => ({ default: m.BrokersPage })),
);

// Machines and fleets (ops and builder tiers, only when the deployment declares fleets)
const MachinesPage = lazy(() =>
  import('./pages/machines/MachinesPage').then((m) => ({ default: m.MachinesPage })),
);
const MachinePage = lazy(() =>
  import('./pages/machines/MachinePage').then((m) => ({ default: m.MachinePage })),
);
const LinesPage = lazy(() =>
  import('./pages/lines/LinesPage').then((m) => ({ default: m.LinesPage })),
);
const LinePage = lazy(() =>
  import('./pages/lines/LinePage').then((m) => ({ default: m.LinePage })),
);

/** The old line path, kept so links land on the fleet. */
function FleetRedirect() {
  const { siteId = '', lineId = '' } = useParams();
  return <Navigate to={`/fleets/${encodeURIComponent(siteId)}/${encodeURIComponent(lineId)}`} replace />;
}

// Home page (overview)
const HomePage = lazy(() =>
  import('./pages/home/HomePage').then((m) => ({ default: m.HomePage })),
);

// Agent pages (all authenticated users)
const AgentsPage = lazy(() =>
  import('./pages/agents/AgentsPage').then((m) => ({ default: m.AgentsPage })),
);
const AgentDetailPage = lazy(() =>
  import('./pages/agents/AgentDetailPage').then((m) => ({ default: m.AgentDetailPage })),
);
const AgentConfigPage = lazy(() =>
  import('./pages/agents/detail/AgentConfigPage').then((m) => ({ default: m.AgentConfigPage })),
);

// Capabilities (all authenticated users)
const CapabilitiesPage = lazy(() =>
  import('./pages/capabilities/CapabilitiesPage').then((m) => ({ default: m.CapabilitiesPage })),
);

// Topics (all authenticated users)
const TopicsPage = lazy(() =>
  import('./pages/topics/TopicsPage').then((m) => ({ default: m.TopicsPage })),
);
const TopicDetailPage = lazy(() =>
  import('./pages/topics/TopicDetailPage').then((m) => ({ default: m.TopicDetailPage })),
);

// ---------------------------------------------------------------------------
// Suspense fallback
// ---------------------------------------------------------------------------

function PageLoader() {
  return (
    <div className="animate-pulse space-y-4">
      <div className="h-8 bg-surface-sunken rounded w-48" />
      <div className="h-40 bg-surface-sunken rounded" />
    </div>
  );
}

function Lazy({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<PageLoader />}>
      {/* flex-1 + min-h-0 forward the shell's height constraint to the page —
          console-style pages (Pace Board) bound their rows against it and
          scroll internally; document-style pages still grow and scroll main. */}
      <div className="animate-page-enter flex flex-col flex-1 min-h-0">{children}</div>
    </Suspense>
  );
}

// ---------------------------------------------------------------------------
// Router & App
// ---------------------------------------------------------------------------

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // The deployment's refresh policy may turn focus refetch on once settings load.
      refetchOnWindowFocus: DEFAULT_REFRESH_POLICY.refetchOnFocus,
      retry: (failureCount, error) => {
        // Don't retry auth errors — apiFetch handles refresh internally
        if (error instanceof Error && error.message === 'Session expired') return false;
        return failureCount < 1;
      },
    },
  },
});

// Force immediate redirect on auth failure — don't wait for React state batching.
// This prevents the "empty pages" scenario where queries error silently and
// components render `data?.items ?? []` as empty arrays before logout propagates.
window.addEventListener('auth:unauthorized', () => {
  queryClient.clear();
  sessionStorage.removeItem('lt_token');
  clearStoredCredentials();
  sessionStorage.removeItem('lt_user_info');
  const base = (window as any).__LT_BASE__ || '';
  const loginPath = `${base}/login`;
  if (window.location.pathname !== loginPath) {
    // Strip the base prefix so React Router's basename doesn't double-apply it
    const fullPath = window.location.pathname + window.location.search;
    const relativePath = base && fullPath.startsWith(base)
      ? fullPath.slice(base.length) || '/'
      : fullPath;
    window.location.href = `${loginPath}?returnTo=${encodeURIComponent(relativePath)}`;
  }
});

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/connect/anthropic', element: <ConnectAnthropicPage /> },
  { path: '/connect/:provider', element: <ConnectAnthropicPage /> },
  { path: '/oauth/consent', element: <OAuthConsentPage /> },
  {
    path: '/',
    element: <Shell />,
    children: [
      // Home — outcome-driven overview
      { index: true, element: <Lazy><HomePage /></Lazy> },

      // Processes section (all authenticated users; HotMesh workflows only)
      {
        element: <RequireNativeEngine />,
        children: [
          { path: 'processes/all', element: <Lazy><ProcessesListPage /></Lazy> },
          { path: 'processes/detail/:originId', element: <Lazy><ProcessDetailPage /></Lazy> },
        ],
      },

      // Credentials (all authenticated users) — legacy path redirects
      { path: 'credentials', element: <Lazy><CredentialsPage /></Lazy> },
      { path: 'connected-apps', element: <Lazy><ConnectedAppsPage /></Lazy> },
      { path: 'connections', element: <Navigate to="/credentials" replace /> },

      // Escalation section (all authenticated users)
      { path: 'escalations', element: <Lazy><EscalationsOverview /></Lazy> },
      { path: 'escalations/available', element: <Lazy><AvailableEscalationsPage /></Lazy> },
      { path: 'escalations/queue', element: <Lazy><OperatorDashboard /></Lazy> },
      { path: 'escalations/detail/:id', element: <Lazy><EscalationDetailPage /></Lazy> },
      // A role's portal: its matrix of pinned views as one page (all authenticated users; panels are role-scoped server-side)
      { path: 'portal/:role/:portal?', element: <Lazy><PortalPage /></Lazy> },

      // Scan station (all authenticated users) — badge + item surface
      { path: 'scan/station', element: <Lazy><ScanStationPage /></Lazy> },

      // Capabilities (all authenticated users)
      { path: 'capabilities', element: <Lazy><CapabilitiesPage /></Lazy> },

      // Agents and topics (builder: superadmin or engineer), matching the
      // sidebar and the server's write gates
      {
        element: <RequireRole roleTypes={['superadmin']} roleNames={['engineer']} />,
        children: [
          { path: 'agents', element: <Lazy><AgentsPage /></Lazy> },
          { path: 'agents/new', element: <Lazy><AgentConfigPage /></Lazy> },
          { path: 'agents/:id', element: <Lazy><AgentDetailPage /></Lazy> },
          { path: 'agents/:id/edit', element: <Lazy><AgentConfigPage /></Lazy> },
          { path: 'topics', element: <Lazy><TopicsPage /></Lazy> },
          { path: 'topics/:topic', element: <Lazy><TopicDetailPage /></Lazy> },
        ],
      },

      // Invoke: open to anyone the server lists an invokable workflow for
      {
        element: <RequireEngineCapability capability="start" />,
        children: [
          {
            element: <RequireInvocable />,
            children: [
              { path: 'workflows/start', element: <Lazy><StartWorkflowPage /></Lazy> },
              { path: 'workflows/durable/invoke', element: <Lazy><DurableInvokePage /></Lazy> },
            ],
          },
        ],
      },

      // Workflows section (builder: superadmin or engineer)
      {
        element: <RequireRole roleTypes={['superadmin']} roleNames={['engineer']} />,
        children: [
          // The execution timeline renders on every engine that exports one.
          { path: 'workflows/durable/executions/:workflowId', element: <Lazy><WorkflowExecutionPage /></Lazy> },
          { path: 'workflows/executions/:workflowId', element: <Lazy><WorkflowExecutionPage /></Lazy> },
          {
            element: <RequireEngineCapability capability="list" />,
            children: [
              { path: 'workflows/executions', element: <Lazy><CertifiedExecutionsPage /></Lazy> },
            ],
          },
          {
            element: <RequireEngineCapability capability="start" />,
            children: [
              { path: 'workflows/registry', element: <Lazy><WorkflowConfigsPage /></Lazy> },
              { path: 'workflows/registry/new', element: <Lazy><WorkflowConfigDetailPage /></Lazy> },
              { path: 'workflows/registry/:workflowType', element: <Lazy><WorkflowConfigDetailPage /></Lazy> },
            ],
          },
          {
            element: <RequireNativeEngine />,
            children: [
              { path: 'workflows', element: <Lazy><WorkflowsOverview /></Lazy> },
              { path: 'workflows/durable/executions', element: <Lazy><DurableExecutionsPage /></Lazy> },
              { path: 'workflows/tasks', element: <Lazy><TasksListPage /></Lazy> },
              { path: 'workflows/tasks/detail/:id', element: <Lazy><TaskDetailPage /></Lazy> },
              { path: 'workflows/cron', element: <Navigate to="/workflows/start?mode=schedule" replace /> },
              { path: 'workflows/workers', element: <Lazy><WorkersPage /></Lazy> },
            ],
          },
        ],
      },

      // MCP section (builder: superadmin or engineer)
      {
        element: <RequireRole roleTypes={['superadmin']} roleNames={['engineer']} />,
        children: [
          // Graph flows + executions — durable orchestration, available without an AI key
          {
            element: <RequireNativeEngine />,
            children: [
              { path: 'mcp/workflows', element: <Lazy><YamlWorkflowsPage /></Lazy> },
              { path: 'mcp/workflows/invoke', element: <Lazy><GraphInvokePage /></Lazy> },
              { path: 'mcp/workflows/:id', element: <Lazy><YamlWorkflowDetailPage /></Lazy> },
              { path: 'mcp/executions', element: <Lazy><McpRunsPage /></Lazy> },
              { path: 'mcp/executions/:jobId', element: <Lazy><McpRunDetailPage /></Lazy> },
            ],
          },

          // Files section
          { path: 'files', element: <Lazy><FilesPage /></Lazy> },

          // Knowledge section
          { path: 'knowledge', element: <Lazy><KnowledgePage /></Lazy> },

          // Design — the LLM authoring add-on. Hidden from nav and unreachable
          // by URL unless an Anthropic key is configured.
          {
            element: <RequireAI />,
            children: [
              {
                element: <RequireNativeEngine />,
                children: [
                  { path: 'mcp', element: <Lazy><McpOverview /></Lazy> },
                  { path: 'mcp/queries', element: <Lazy><McpQueryPage /></Lazy> },
                  { path: 'mcp/queries/:workflowId', element: <Lazy><McpQueryDetailPage /></Lazy> },
                ],
              },
              { path: 'mcp/tools', element: <Navigate to="/mcp/servers" replace /> },
              { path: 'mcp/servers', element: <Lazy><McpServersPage /></Lazy> },
              { path: 'mcp/servers/new', element: <Lazy><McpServerDetailPage /></Lazy> },
              { path: 'mcp/servers/:serverId', element: <Lazy><McpServerDetailPage /></Lazy> },
            ],
          },
        ],
      },

      // Operations: overview of active work across stations. Open to every
      // login — the board is aggregate counts and trends, readonly by nature.
      // The two boards share one component; the route picks pace vs trend.
      // Metrics narrow server-side to role membership when publicPaceBoard is
      // off, so these need no role gate. /operations is the legacy redirect.
      { path: 'pace', element: <Lazy><OperationsPage /></Lazy> },
      { path: 'trends', element: <Lazy><OperationsPage /></Lazy> },
      { path: 'operations', element: <Navigate to="/pace" replace /> },

      // Machines and fleets: the machine surface, reachable only when settings carry machines.
      {
        element: <RequireRole roleTypes={['admin', 'superadmin']} roleNames={['engineer']} />,
        children: [
          {
            element: <RequireMachines />,
            children: [
              { path: 'machines', element: <Lazy><MachinesPage /></Lazy> },
              { path: 'machines/:siteId/:fleetId/:machineId', element: <Lazy><MachinePage /></Lazy> },
              { path: 'fleets', element: <Lazy><LinesPage /></Lazy> },
              { path: 'fleets/:siteId/:lineId', element: <Lazy><LinePage /></Lazy> },
              { path: 'lines', element: <Navigate to="/fleets" replace /> },
              { path: 'lines/:siteId/:lineId', element: <FleetRedirect /> },
            ],
          },
          {
            element: <RequireBrokers />,
            children: [{ path: 'brokers', element: <Lazy><BrokersPage /></Lazy> }],
          },
        ],
      },

      // Admin: Accounts (admin type, superadmin, or engineer — scoped view for non-builders)
      {
        element: <RequireRole roleTypes={['admin', 'superadmin']} roleNames={['engineer']} />,
        children: [
          { path: 'admin', element: <Lazy><AdminDashboard /></Lazy> },
          { path: 'admin/users', element: <Lazy><UsersPage /></Lazy> },
          { path: 'admin/escalation-chains', element: <Navigate to="/admin/roles" replace /> },
          { path: 'admin/roles', element: <Lazy><RolesPage /></Lazy> },
          { path: 'admin/roles/:role', element: <Lazy><RoleDetailPage /></Lazy> },
          { path: 'admin/roles/:role/schema', element: <Lazy><EscalationSchemaPage /></Lazy> },
          { path: 'admin/roles/:role/list-schema', element: <Lazy><EscalationListSchemaPage /></Lazy> },
          { path: 'admin/scan-codes', element: <Lazy><ScanCodesPage /></Lazy> },
          { path: 'admin/scan-codes/:version', element: <Lazy><ScanSchemeDetailPage /></Lazy> },
          { path: 'admin/labels/history', element: <Lazy><LabelJobsPage /></Lazy> },
          { path: 'admin/personas', element: <Lazy><PersonasPage /></Lazy> },
          { path: 'admin/personas/:key', element: <Lazy><PersonaDetailPage /></Lazy> },
        ],
      },

      // Admin: Builder-only (bots, infrastructure)
      {
        element: <RequireRole roleTypes={['superadmin']} roleNames={['engineer']} />,
        children: [
          { path: 'admin/bots', element: <Navigate to="/admin/users?tab=service-accounts" replace /> },
          {
            element: <RequireNativeEngine />,
            children: [
              {
                element: <RequireFeature flag="dbMaintenance" />,
                children: [
                  { path: 'admin/maintenance', element: <Lazy><MaintenancePage /></Lazy> },
                ],
              },
              { path: 'admin/controlplane', element: <Lazy><ControlPlanePage /></Lazy> },
              { path: 'admin/streams', element: <Lazy><StreamMessagesPage /></Lazy> },
            ],
          },
        ],
      },
    ],
  },
], { basename: (window as any).__LT_BASE__ || '/' });

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <EventTransportProvider>
          <RouterProvider router={router} />
        </EventTransportProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
