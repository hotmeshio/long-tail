import { useCallback, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import {
  MACHINE_LINE_INDEX_QUERY_KEY,
  MACHINE_LINES_QUERY_KEY,
  machineLineQueryKey,
  machineWirePattern,
  useLine,
  useLineIndex,
  type WireEvent,
} from '../../api/machines';
import { MACHINE_INDEX_QUERY_KEY, machinesWithTag } from '../../api/machine-index';
import { useInvocableWorkflows } from '../../api/workflows';
import { PageHeader } from '../../components/common/layout/PageHeader';
import { useAccess } from '../../hooks/useAccess';
import { useEventSubscriptions } from '../../hooks/useEventContext';
import { useThrottledInvalidation } from '../../hooks/useEventHooks';
import { useEventFeedPatterns } from '../../hooks/useEventFeedPatterns';
import { useShellPanel } from '../../hooks/useShellPanel';
import { useWireTape } from '../../hooks/useWireTape';
import { formatDateTime } from '../../lib/format';
import { invokeUrl } from '../../lib/invoke-url';
import { FleetDefinition } from './FleetDefinition';
import { FleetFacts } from './FleetFacts';
import { DECLARE_PANEL_KEY, DECLARE_PANEL_WIDTH, LineDeclarePanel } from './LineDeclarePanel';
import { TapeSection } from './TapeSection';
import { WireDetailPanel, WIRE_PANEL_KEY } from './WireDetailPanel';

const WIRE_PANEL_WIDTH = 420;

/** The fleet refreshes through the LIST tier on its own wire events. */
function useFleetRefresh(siteId: string, lineId: string) {
  const invalidate = useThrottledInvalidation('LIST');
  const patterns = useMemo(() => [machineWirePattern(siteId, lineId)], [siteId, lineId]);
  useEventSubscriptions(patterns, () => invalidate([machineLineQueryKey(siteId, lineId)]));
}

/** The fleet's provisioning workflow, when code names one and the viewer may invoke it. */
function useProvision(workflowType: string | null | undefined): string | null {
  const { data: invocable } = useInvocableWorkflows({ enabled: !!workflowType });
  if (!workflowType) return null;
  return invocable?.some((w) => w.workflow_type === workflowType) ? workflowType : null;
}

/**
 * One fleet: what it is and how it is defined, a way to its machines on the
 * Machines page, and every message its machines send and receive, live. A
 * machine joins through the workflow the fleet names in code as `provision`.
 */
export function LinePage() {
  const { siteId = '', lineId = '' } = useParams<{ siteId: string; lineId: string }>();
  const { canAdminister } = useAccess();
  const invalidate = useThrottledInvalidation('LIST');
  const { data: line, isLoading, error } = useLine(siteId, lineId);
  const { setPanel, closePanel } = useShellPanel();
  const [fullscreen, setFullscreen] = useState(false);
  const { userPatterns, addPattern } = useEventFeedPatterns();
  useFleetRefresh(siteId, lineId);
  const tape = useWireTape(siteId, lineId);
  const wirePattern = machineWirePattern(siteId, lineId);
  const machines = line?.summary?.machines ?? [];

  const { data: fleetIndex } = useLineIndex({ site: siteId, fleet: lineId, limit: 1, offset: 0 });
  const fleetRow = fleetIndex?.lines.find((l) => l.siteId === siteId && l.lineId === lineId);
  const provision = useProvision(fleetRow?.provision);
  const refresh = useCallback(
    () => invalidate([machineLineQueryKey(siteId, lineId), [MACHINE_INDEX_QUERY_KEY], [MACHINE_LINES_QUERY_KEY], [MACHINE_LINE_INDEX_QUERY_KEY]]),
    [invalidate, siteId, lineId],
  );

  const openEdit = useCallback(() => {
    if (!fleetRow) return;
    setPanel(
      <LineDeclarePanel initial={fleetRow} onClose={() => closePanel(DECLARE_PANEL_KEY)} onDone={refresh} />,
      { key: DECLARE_PANEL_KEY, width: DECLARE_PANEL_WIDTH },
    );
  }, [fleetRow, setPanel, closePanel, refresh]);
  const openWire = useCallback((event: WireEvent) => {
    setPanel(<WireDetailPanel event={event} onClose={() => closePanel(WIRE_PANEL_KEY)} />, { key: WIRE_PANEL_KEY, width: WIRE_PANEL_WIDTH });
  }, [setPanel, closePanel]);

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <PageHeader
        title={<span className="font-mono">{siteId} · {lineId}</span>}
        actions={
          <span className="flex items-center gap-4">
            {line?.leading && line.takenAt && <span className="text-2xs text-text-quaternary">leading since {formatDateTime(line.takenAt)}</span>}
            {provision && (
              <Link to={invokeUrl(provision, { siteId, fleetId: lineId })} className="inline-flex items-center gap-1 text-2xs icon-link" data-testid="provision-machine">
                <Plus className="w-3 h-3" />
                Provision a machine
              </Link>
            )}
          </span>
        }
      />

      <FleetFacts siteId={siteId} row={fleetRow} machines={machines} onEdit={canAdminister ? openEdit : undefined} />
      {isLoading && <p className="text-2xs text-text-tertiary italic mb-4">Loading the fleet…</p>}
      {error && <p className="text-2xs text-status-error mb-4">{(error as Error).message}</p>}
      {line && !line.leading && (
        <p className="text-xs text-text-secondary mb-4" data-testid="standing-by">
          Standing by. Another replica leads this fleet; the tape stays live from the leader.
        </p>
      )}
      {line && line.contested.length > 0 && (
        <p className="text-2xs text-status-warning mb-4">Contested: {line.contested.map((c) => `${c.address} at ${c.station}`).join(', ')}</p>
      )}

      <div className="grid grid-cols-1 gap-6 mb-6">
        <FleetDefinition row={fleetRow} machines={machines} />
        <Link to={machinesWithTag('fleet', lineId)} className="text-xs icon-link self-start" data-testid="fleet-machines">
          {machines.length} machine{machines.length === 1 ? '' : 's'} on the Machines page
        </Link>
      </div>

      <div className="flex-1 min-h-[18rem] flex flex-col">
        <TapeSection
          events={tape.events}
          total={tape.total}
          paused={tape.paused}
          heldCount={tape.heldCount}
          filters={tape.filters}
          machines={tape.machines}
          channels={tape.channels}
          setFilter={tape.setFilter}
          togglePause={tape.togglePause}
          clear={tape.clear}
          onOpen={openWire}
          fullscreen={fullscreen}
          onFullscreen={setFullscreen}
          watching={userPatterns.includes(wirePattern)}
          onWatch={() => addPattern(wirePattern)}
        />
      </div>
    </div>
  );
}
