import { CalendarClock, PanelRightOpen, Play } from 'lucide-react';
import {
  useRetentionSchedules,
  useRetentionSessionCommand,
  useRetentionSessions,
  type RetentionSession,
} from '../../../../../api/retention';
import { UserName } from '../../../../../components/common/display/UserName';
import { FilterBar, FilterSelect } from '../../../../../components/common/data/FilterBar';
import { StickyPagination } from '../../../../../components/common/data/StickyPagination';
import { useFilterParams } from '../../../../../hooks/useFilterParams';
import { formatCount, formatDuration } from '../../../../../lib/format';
import { formatInstant } from '../helpers';
import { SessionStatusChip, describePauseReason } from '../status';
import { sessionDurationMs, summarizeScope } from '../summary';

const ICON_BUTTON = 'icon-link p-1.5 rounded-md hover:bg-surface-hover disabled:opacity-40';

const STATUS_OPTIONS = [
  { value: 'running', label: 'Running' },
  { value: 'paused', label: 'Paused' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'failed', label: 'Failed' },
  { value: 'interrupted', label: 'Interrupted' },
  { value: 'skipped', label: 'Skipped' },
];

const KIND_OPTIONS = [
  { value: 'manual', label: 'Manual' },
  { value: 'scheduled', label: 'Scheduled' },
];

/** Every session, newest first: who ran what, how far it got, and what to do next. */
export function HistorySection({ onOpenSession, onSchedule }: {
  onOpenSession: (sessionId: string) => void;
  onSchedule: (session: RetentionSession) => void;
}) {
  // Filters and the page ride the URL (?status=failed&page=2), so a link lands on the same view.
  const { filters, setFilter, pagination } = useFilterParams({ filters: { status: '', kind: '' } });
  const sessionsQuery = useRetentionSessions({
    status: (filters.status || undefined) as RetentionSession['status'] | undefined,
    kind: (filters.kind || undefined) as RetentionSession['kind'] | undefined,
    limit: pagination.pageSize,
    offset: pagination.offset,
  });
  const schedules = useRetentionSchedules().data?.schedules ?? [];
  const command = useRetentionSessionCommand();
  const scheduleName = (id: string | null) => schedules.find((s) => s.id === id)?.name ?? 'a schedule';

  const sessions = sessionsQuery.data?.sessions ?? [];
  const total = sessionsQuery.data?.total ?? 0;
  const filtered = Boolean(filters.status || filters.kind);

  return (
    <div className="space-y-4 animate-page-enter">
      <FilterBar>
        <FilterSelect label="Status" value={filters.status} onChange={(v) => setFilter('status', v)} options={STATUS_OPTIONS} />
        <FilterSelect label="Kind" value={filters.kind} onChange={(v) => setFilter('kind', v)} options={KIND_OPTIONS} />
      </FilterBar>

      {sessionsQuery.isLoading && <p className="text-sm text-text-tertiary">Loading sessions…</p>}
      {sessionsQuery.error && <p role="alert" className="text-sm text-status-error">{(sessionsQuery.error as Error).message}</p>}
      {!sessionsQuery.isLoading && !sessionsQuery.error && sessions.length === 0 && (
        <div className="py-10 text-center space-y-1">
          {filtered ? (
            <p className="text-sm text-text-secondary">Sessions matching these filters appear here.</p>
          ) : (
            <>
              <p className="text-sm text-text-secondary">Sessions appear here once a cleanup runs.</p>
              <p className="text-xs text-text-tertiary">Start one from New cleanup.</p>
            </>
          )}
        </div>
      )}

      <ul className="@container divide-y divide-surface-border/60" aria-label="Sessions">
        {sessions.map((s) => {
          const reason = s.error ?? describePauseReason(s.pauseReason);
          const duration = sessionDurationMs(s);
          return (
            <li
              key={s.id}
              className="py-3 grid grid-cols-1 @table:grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.9fr)_auto] gap-x-6 gap-y-1.5 items-center"
            >
              <div className="min-w-0 text-xs">
                <p className="text-text-primary">{formatInstant(s.startedAt)}</p>
                <p className="text-text-secondary truncate">
                  <UserName userId={s.startedBy} className="truncate" /> · {s.kind === 'scheduled' ? `Scheduled by ${scheduleName(s.scheduleId)}` : 'Manual'}
                </p>
              </div>
              <div className="min-w-0 text-xs">
                <p className="text-text-primary truncate" title={summarizeScope(s.scope)}>{summarizeScope(s.scope)}</p>
                <p className="text-text-tertiary font-mono truncate">{s.appId}</p>
              </div>
              <div className="min-w-0 text-xs tabular-nums">
                <p className="text-text-primary">{formatCount(s.totals.deleted)} / {formatCount(s.totals.planned)}</p>
                <p className="text-text-tertiary">{duration == null ? 'In progress' : formatDuration(duration)}</p>
              </div>
              <div className="min-w-0">
                <SessionStatusChip status={s.status} reason={reason} />
              </div>
              <div className="flex items-center gap-1 justify-start @table:justify-end">
                <button type="button" className={ICON_BUTTON} aria-label="Open session details" title="Details" onClick={() => onOpenSession(s.id)}>
                  <PanelRightOpen className="w-4 h-4" strokeWidth={1.5} />
                </button>
                {s.resumable && (
                  <button
                    type="button" className={ICON_BUTTON} aria-label="Resume session" title="Resume from the last committed batch"
                    disabled={command.isPending}
                    onClick={() => command.mutate({ id: s.id, command: 'resume' })}
                  >
                    <Play className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                )}
                {s.scope.length > 0 && (
                  <button type="button" className={ICON_BUTTON} aria-label="Run this on a cadence" title="Run this on a cadence" onClick={() => onSchedule(s)}>
                    <CalendarClock className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {command.error && <p role="alert" className="text-xs text-status-error">{command.error.message}</p>}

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
    </div>
  );
}
