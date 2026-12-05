import { Zap, Bot, Radio, Gauge, TrendingUp, Factory, Cpu, Repeat } from 'lucide-react';
import { SidebarNav, type NavEntry } from './SidebarNav';
import type { ViewAsRole } from '../../lib/view-as';

/**
 * "Monitor" — the reactive, event-driven surface (choreography).
 * Builders configure automations, topics, and capabilities here. Operations
 * (COO view) is the first entry for admins and builders.
 *
 * Operators and engineers have no choreography section: their work lives in the
 * Task Queues section (per-lane, rendered by the shell) and the Claimed card on
 * the home page. The old generic "My Queue" / "All" links are retired.
 *
 * `viewAs` overrides the rendered variant when the user is simulating a lower role:
 * - 'engineer' → task queues only (no Monitor)
 * - 'admin'    → shows the Pace Board (same as the isOps branch)
 * - 'operator' → task queues only
 */
export function ChoreographySidebar({
  aiEnabled = false,
  isBuilder = false,
  isOps = false,
  viewAs = null,
  canSeePaceBoard = false,
  showLines = false,
  showBrokers = false,
}: {
  aiEnabled?: boolean;
  isBuilder?: boolean;
  isOps?: boolean;
  viewAs?: ViewAsRole | null;
  // The Pace Board is a cross-role view — admins and superadmins only. Engineers
  // are builders and see everything else here, but not this.
  canSeePaceBoard?: boolean;
  // Machines and fleets are an opt-in surface: the entries render only when the
  // deployment declares fleets, for the ops and builder tiers that read them.
  showLines?: boolean;
  // Brokers are an opt-in surface: the entry renders only when the deployment
  // declares brokers, for the same tiers.
  showBrokers?: boolean;
}) {
  const boardEntries: NavEntry[] = [
    { to: '/pace', label: 'Pace Board', icon: Gauge },
    { to: '/trends', label: 'Trend Board', icon: TrendingUp },
  ];
  const lineEntries: NavEntry[] = showLines
    ? [{ to: '/fleets', label: 'Fleets', icon: Factory }, { to: '/machines', label: 'Machines', icon: Cpu }]
    : [];
  const brokerEntries: NavEntry[] = showBrokers ? [{ to: '/brokers', label: 'Brokers', icon: Repeat }] : [];

  // Operator or engineer view: their work lives in the Task Queues section
  // (shell) and the home Claimed card — but the Pace Board, when public,
  // reaches every login.
  if (!isBuilder && (!isOps || viewAs === 'engineer' || viewAs === 'operator')) {
    return canSeePaceBoard ? <SidebarNav heading="Monitor" entries={boardEntries} /> : null;
  }

  if (!isBuilder) {
    // Admin/ops only (not builder) — pace board
    return <SidebarNav heading="Monitor" entries={[...(canSeePaceBoard ? boardEntries : []), ...lineEntries, ...brokerEntries]} />;
  }

  // Full builder view — the Pace Board only for tiers that can read it.
  const entries: NavEntry[] = [
    ...(canSeePaceBoard ? boardEntries : []),
    ...lineEntries,
    ...brokerEntries,
    { to: '/topics', label: 'Event Topics', icon: Radio },
    { to: '/agents', label: aiEnabled ? 'Agents' : 'Automations', icon: Bot },
    { to: '/capabilities', label: 'Capabilities', icon: Zap },
  ];

  return <SidebarNav heading="Monitor" entries={entries} />;
}
