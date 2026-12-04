import { Link } from 'react-router-dom';
import { ExternalLink, X } from 'lucide-react';
import type { LTEscalationRecord } from '../../api/types';
import { JsonViewer } from '../../components/common/data/JsonViewer';
import { UserName } from '../../components/common/display/UserName';
import { PanelField } from '../../components/common/layout/SlidePanel';
import { formatDateTime } from '../../lib/format';
import { aggregateLine, escalationPath, kindOf, outcomeOf, payloadOf } from './history-display';

export const MACHINE_RECORD_PANEL_KEY = 'machine-record';
export const MACHINE_RECORD_PANEL_WIDTH = 460;

/** One escalation from the machine's story in full: when, how it ended, what it kept, and its facets. */
export function MachineRecordPanel({ record, onClose }: { record: LTEscalationRecord; onClose: () => void }) {
  const aggregate = aggregateLine(record);
  const payload = payloadOf(record);
  return (
    <div className="h-full flex flex-col">
      <div className="flex items-start justify-between px-5 pt-5 pb-3 border-b border-surface-border/40">
        <div className="min-w-0">
          <p className="text-2xs font-semibold uppercase tracking-widest text-text-tertiary normal-case font-mono">{kindOf(record)}</p>
          <p className="text-sm text-text-primary mt-0.5 break-words">{record.description ?? record.id}</p>
        </div>
        <button onClick={onClose} className="icon-link shrink-0 ml-2" title="Close">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          <PanelField label="Opened">{formatDateTime(record.created_at)}</PanelField>
          <PanelField label="Ended">{record.resolved_at ? formatDateTime(record.resolved_at) : '—'}</PanelField>
          <PanelField label="Status">{record.status}</PanelField>
          <PanelField label="Outcome"><span className="font-mono">{outcomeOf(record)}</span></PanelField>
          <PanelField label="Queue"><span className="font-mono">{record.role}</span></PanelField>
          <PanelField label="Held by">{record.assigned_to ? <UserName userId={record.assigned_to} /> : '—'}</PanelField>
          {aggregate && (
            <div className="col-span-2">
              <PanelField label="Kept">{aggregate}</PanelField>
            </div>
          )}
        </dl>

        <Link to={escalationPath(record.id)} className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline">
          <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
          Open the escalation
        </Link>

        <JsonViewer data={record.metadata ?? {}} label="Facets" />
        {Object.keys(payload).length > 0 && <JsonViewer data={payload} label="Resolution" />}
      </div>
    </div>
  );
}
