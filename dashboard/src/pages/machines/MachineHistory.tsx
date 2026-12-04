import { Link } from 'react-router-dom';
import { PanelRightOpen } from 'lucide-react';
import { useMachineHistory } from '../../api/machine-index';
import type { LTEscalationRecord } from '../../api/types';
import { FilterBar, FilterSelect } from '../../components/common/data/FilterBar';
import { StickyPagination } from '../../components/common/data/StickyPagination';
import { DateValue } from '../../components/common/display/DateValue';
import { useFilterParams } from '../../hooks/useFilterParams';
import { formatDateTime } from '../../lib/format';
import { aggregateLine, escalationPath, kindOf, outcomeOf } from './history-display';
import { HISTORY_KIND_OPTIONS, HISTORY_STATUS_OPTIONS } from './history-kinds';

const STATUS_DOT: Record<string, string> = {
  pending: 'bg-accent',
  resolved: 'bg-status-success-graphic',
  cancelled: 'bg-text-quaternary',
  expired: 'bg-status-warning',
};

const ICON_BUTTON = 'icon-link p-1.5 rounded-md hover:bg-surface-hover';

/** One escalation in the machine's story: when, what, what it said, how it ended. */
export function RecordRow({ record, onOpen }: { record: LTEscalationRecord; onOpen: (record: LTEscalationRecord) => void }) {
  const aggregate = aggregateLine(record);
  const open = record.status === 'pending';
  return (
    <li
      data-testid="history-item"
      className="py-2.5 grid grid-cols-1 @table:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,2.2fr)_minmax(0,1.1fr)_auto] gap-x-6 gap-y-1 items-center"
    >
      <div className="min-w-0 text-xs">
        <p className="text-text-primary tabular-nums truncate">{formatDateTime(record.created_at)}</p>
        <DateValue date={record.created_at} format="relative" className="text-2xs" />
      </div>
      <p className="min-w-0 text-2xs font-mono text-text-secondary truncate" title={kindOf(record)}>{kindOf(record)}</p>
      <div className="min-w-0 text-xs">
        <Link to={escalationPath(record.id)} className="block text-accent hover:underline truncate" title={record.description ?? record.id}>
          {record.description ?? record.id}
        </Link>
        {aggregate && <p className="text-2xs text-text-tertiary truncate" title={aggregate}>{aggregate}</p>}
      </div>
      <div className="min-w-0 text-xs">
        <p className={`inline-flex items-center gap-2 max-w-full font-mono ${open ? 'text-accent' : 'text-text-primary'}`}>
          <span className={`w-2 h-2 shrink-0 rounded-full dot-ring ${STATUS_DOT[record.status] ?? 'bg-text-quaternary'}`} aria-hidden />
          <span className="truncate" title={outcomeOf(record)}>{outcomeOf(record)}</span>
        </p>
        {record.resolved_at && <p className="text-2xs text-text-quaternary tabular-nums truncate">until {formatDateTime(record.resolved_at)}</p>}
      </div>
      <div className="flex justify-start @table:justify-end">
        <button type="button" className={ICON_BUTTON} aria-label="Open details" title="Details" onClick={() => onOpen(record)}>
          <PanelRightOpen className="w-4 h-4" strokeWidth={1.5} />
        </button>
      </div>
    </li>
  );
}

export function RecordList({ records, onOpen, label }: { records: LTEscalationRecord[]; onOpen: (record: LTEscalationRecord) => void; label: string }) {
  return (
    <ul className="@container divide-y divide-surface-border/60" aria-label={label}>
      {records.map((r) => <RecordRow key={r.id} record={r} onOpen={onOpen} />)}
    </ul>
  );
}

/** Every escalation that named the machine, newest first, filtered and paged on the server. */
export function HistorySection({ siteId, fleetId, machineId, onOpen }: {
  siteId: string;
  fleetId: string;
  machineId: string;
  onOpen: (record: LTEscalationRecord) => void;
}) {
  // Filters and the page ride the URL (?kind=handoff&page=2), so a link lands on the same view.
  const { filters, setFilter, pagination } = useFilterParams({ filters: { kind: '', status: '' } });
  const history = useMachineHistory(siteId, fleetId, machineId, {
    type: filters.kind || undefined,
    status: filters.status || undefined,
    limit: pagination.pageSize,
    offset: pagination.offset,
  });
  const records = history.data?.escalations ?? [];
  const total = history.data?.total ?? 0;
  const filtered = Boolean(filters.kind || filters.status);

  return (
    <section aria-label={`History · ${total}`} className="space-y-4 animate-page-enter">
      <FilterBar>
        <FilterSelect label="Kind" value={filters.kind} onChange={(v) => setFilter('kind', v)} options={HISTORY_KIND_OPTIONS} />
        <FilterSelect label="Status" value={filters.status} onChange={(v) => setFilter('status', v)} options={HISTORY_STATUS_OPTIONS} />
      </FilterBar>

      {history.isLoading && <p className="text-sm text-text-tertiary">Loading history…</p>}
      {history.error && <p role="alert" className="text-sm text-status-error">{(history.error as Error).message}</p>}
      {!history.isLoading && !history.error && records.length === 0 && (
        <p className="py-10 text-center text-sm text-text-secondary">
          {filtered ? 'Escalations matching these filters appear here.' : 'Escalations that name this machine appear here.'}
        </p>
      )}

      <RecordList records={records} onOpen={onOpen} label="History" />

      {total > 0 && (
        <StickyPagination
          page={pagination.page}
          totalPages={pagination.totalPages(total)}
          onPageChange={pagination.setPage}
          total={total}
          pageSize={pagination.pageSize}
          onPageSizeChange={pagination.setPageSize}
        />
      )}
    </section>
  );
}
