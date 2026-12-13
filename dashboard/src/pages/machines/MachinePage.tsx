import { useCallback, useEffect, useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Pencil } from 'lucide-react';
import {
  MACHINE_HISTORY_QUERY_KEY,
  MACHINE_INDEX_QUERY_KEY,
  fleetPath,
  useMachine,
  useMachineHistory,
} from '../../api/machine-index';
import { machineWirePattern, useLines, MACHINE_LINES_QUERY_KEY, type WireEvent } from '../../api/machines';
import type { LTEscalationRecord } from '../../api/types';
import { PageHeader } from '../../components/common/layout/PageHeader';
import { useAccess } from '../../hooks/useAccess';
import { useEventSubscriptions } from '../../hooks/useEventContext';
import { useThrottledInvalidation } from '../../hooks/useEventHooks';
import { useShellPanel } from '../../hooks/useShellPanel';
import { useWireTape } from '../../hooks/useWireTape';
import { escalationPattern } from '../../lib/events/subjects';
import { WireTape } from '../lines/WireTape';
import { WireDetailPanel, WIRE_PANEL_KEY } from '../lines/WireDetailPanel';
import { DefinitionSection } from './MachineDefinition';
import { MachineEditPanel, MACHINE_EDIT_PANEL_KEY, MACHINE_EDIT_PANEL_WIDTH } from './MachineEditPanel';
import { HistorySection } from './MachineHistory';
import { CommandSection, NowSection } from './MachineNow';
import { MachineRecordPanel, MACHINE_RECORD_PANEL_KEY, MACHINE_RECORD_PANEL_WIDTH } from './MachineRecordPanel';
import { MachineStrip } from './MachineStrip';
import { COMMAND_SECTION, MachineSectionTabs, useMachineSection } from './machine-sections';
import { MACHINE_TONE_DOT, MACHINE_TONE_LABEL, machineTone } from './machine-display';

const OPEN_LIMIT = 50;
const PENDING = 'pending';
const WIRE_PANEL_WIDTH = 420;

/** The machine refreshes when its fleet's wire moves or an escalation on its role does. */
function useMachineRefresh(siteId: string, fleetId: string, role: string | undefined) {
  const invalidate = useThrottledInvalidation('LIST');
  const patterns = useMemo(
    () => [machineWirePattern(siteId, fleetId), escalationPattern({ role: role ?? null })],
    [siteId, fleetId, role],
  );
  useEventSubscriptions(patterns, () => invalidate([[MACHINE_INDEX_QUERY_KEY], [MACHINE_HISTORY_QUERY_KEY]]));
}

/**
 * One machine as a console: its figures always in view, then one section at a
 * time: what it is doing now, the command console, everything it has done as
 * escalations, its wire, and its definition.
 * Details open in the side panel, so the page keeps its place.
 */
export function MachinePage() {
  const { siteId = '', fleetId = '', machineId = '' } = useParams<{ siteId: string; fleetId: string; machineId: string }>();
  const navigate = useNavigate();
  const { isOps, isBuilder, canAdminister } = useAccess();
  const { setPanel, closePanel } = useShellPanel();
  const invalidate = useThrottledInvalidation('LIST');
  const [requested, setSection] = useMachineSection();

  const { data: machine, isLoading } = useMachine(siteId, fleetId, machineId);
  const now = useMachineHistory(siteId, fleetId, machineId, { status: PENDING, limit: OPEN_LIMIT, offset: 0 });
  const { data: fleets = [] } = useLines();
  const summary = fleets.find((f) => f.siteId === siteId && f.lineId === fleetId)?.machines.find((m) => m.machineId === machineId);
  useMachineRefresh(siteId, fleetId, machine?.role);

  const tape = useWireTape(siteId, fleetId);
  const { setFilter: setTapeFilter } = tape;
  useEffect(() => {
    setTapeFilter({ machine: machineId });
  }, [setTapeFilter, machineId]);

  const refresh = useCallback(() => {
    invalidate([[MACHINE_INDEX_QUERY_KEY], [MACHINE_HISTORY_QUERY_KEY], [MACHINE_LINES_QUERY_KEY]]);
  }, [invalidate]);

  const openEdit = useCallback(() => {
    if (!machine) return;
    setPanel(
      <MachineEditPanel
        siteId={siteId}
        fleetId={fleetId}
        machine={machine.definition}
        onClose={() => closePanel(MACHINE_EDIT_PANEL_KEY)}
        onDone={(id) => {
          refresh();
          if (!id) navigate(fleetPath({ siteId, fleetId }));
        }}
      />,
      { key: MACHINE_EDIT_PANEL_KEY, width: MACHINE_EDIT_PANEL_WIDTH },
    );
  }, [machine, siteId, fleetId, setPanel, closePanel, refresh, navigate]);

  const openRecord = useCallback((record: LTEscalationRecord) => {
    setPanel(<MachineRecordPanel record={record} onClose={() => closePanel(MACHINE_RECORD_PANEL_KEY)} />, {
      key: MACHINE_RECORD_PANEL_KEY,
      width: MACHINE_RECORD_PANEL_WIDTH,
    });
  }, [setPanel, closePanel]);

  const openWire = useCallback((event: WireEvent) => {
    setPanel(<WireDetailPanel event={event} onClose={() => closePanel(WIRE_PANEL_KEY)} />, { key: WIRE_PANEL_KEY, width: WIRE_PANEL_WIDTH });
  }, [setPanel, closePanel]);

  useEffect(() => () => {
    closePanel(MACHINE_EDIT_PANEL_KEY);
    closePanel(MACHINE_RECORD_PANEL_KEY);
    closePanel(WIRE_PANEL_KEY);
  }, [closePanel]);

  if (isLoading) return <p className="text-2xs text-text-tertiary italic">Loading {machineId}…</p>;
  if (!machine) {
    return (
      <div>
        <PageHeader title={machineId} />
        <p className="text-xs text-text-secondary">
          {siteId} · {fleetId} has no machine {machineId}. <Link to="/machines" className="text-accent hover:underline">Find it among the machines</Link>.
        </p>
      </div>
    );
  }

  const tone = machineTone(machine);
  const commandable = (isOps || isBuilder) && summary ? summary : null;
  const section = requested === COMMAND_SECTION && !commandable ? 'now' : requested;
  const open = now.data?.escalations ?? [];

  return (
    <div>
      <PageHeader
        title={machine.machineId}
        actions={(
          <div className="flex items-center gap-3">
            <MachineSectionTabs canCommand={!!commandable} />
            {canAdminister && (
              <button type="button" onClick={openEdit} aria-label="Edit machine" title="Edit machine" className="icon-link p-1.5 rounded-md hover:bg-surface-hover">
                <Pencil className="w-4 h-4" strokeWidth={1.5} />
              </button>
            )}
          </div>
        )}
      />
      <div className="flex items-center gap-3 flex-wrap -mt-2 mb-5 text-2xs font-mono text-text-tertiary">
        <span className={`w-2.5 h-2.5 rounded-full dot-ring ${MACHINE_TONE_DOT[tone]}`} title={MACHINE_TONE_LABEL[tone]} />
        <Link to={fleetPath(machine)} className="hover:underline">{machine.siteId} · {machine.fleetId}</Link>
        <span>{machine.process} · {machine.role}</span>
        {machine.description && <span className="font-sans truncate">{machine.description}</span>}
      </div>

      <div className="space-y-8">
        <MachineStrip machine={machine} open={open} />

        {section === 'now' && (
          <NowSection open={open} machine={machine} onOpen={openRecord} onCommand={commandable ? () => setSection(COMMAND_SECTION) : undefined} />
        )}
        {section === COMMAND_SECTION && commandable && (
          <CommandSection machine={machine} summary={commandable} siteId={siteId} fleetId={fleetId} />
        )}
        {section === 'history' && <HistorySection siteId={siteId} fleetId={fleetId} machineId={machineId} onOpen={openRecord} />}
        {section === 'wire' && (
          <section aria-label="Wire" className="h-[62vh] min-h-80 flex flex-col animate-page-enter">
            <WireTape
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
            />
          </section>
        )}
        {section === 'definition' && <DefinitionSection machine={machine} onEdit={canAdminister ? openEdit : undefined} />}
      </div>
    </div>
  );
}
