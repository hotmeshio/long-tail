import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import {
  MACHINE_LINE_INDEX_QUERY_KEY,
  MACHINE_LINES_QUERY_KEY,
  machineLinePattern,
  machineLogPattern,
  useLineIndex,
  type LineIndexRow,
  type LineSort,
} from '../../api/machines';
import { DataTable } from '../../components/common/data/DataTable';
import { FilterBar, FilterInput, FilterSelect } from '../../components/common/data/FilterBar';
import { StickyPagination } from '../../components/common/data/StickyPagination';
import { PageHeader } from '../../components/common/layout/PageHeader';
import { useAccess } from '../../hooks/useAccess';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useEventSubscriptions } from '../../hooks/useEventContext';
import { useThrottledInvalidation } from '../../hooks/useEventHooks';
import { useFilterParams } from '../../hooks/useFilterParams';
import { useShellPanelOptional } from '../../hooks/useShellPanel';
import { LineDeclarePanel, DECLARE_PANEL_KEY, DECLARE_PANEL_WIDTH } from './LineDeclarePanel';
import { lineColumns, linePath } from './LineIndexColumns';
import { groupBySiteLine, SORT_OPTIONS, type LineGroup, type SiteGroup } from './line-index';

const PAGE_SIZE = 50;
const SETTINGS_QUERY_KEY = 'settings';
const ATTENTION_ON = 'true';
const DEFAULT_SORT: LineSort = 'attention';

const COPY = {
  undeclared: 'Fleets appear here once the server declares them.',
  none: 'No fleets declared yet.',
  noMatch: 'No fleet matches.',
  loading: 'Loading fleets…',
} as const;

/** The index refreshes through the LIST tier when a line is declared or retired, or a gateway logs. */
function useIndexRefresh() {
  const invalidate = useThrottledInvalidation('LIST');
  const patterns = useMemo(() => [machineLinePattern(), machineLogPattern()], []);
  useEventSubscriptions(patterns, () => {
    invalidate([[MACHINE_LINE_INDEX_QUERY_KEY], [MACHINE_LINES_QUERY_KEY], [SETTINGS_QUERY_KEY]]);
  });
}

const SITE_WIDE = 'Site-wide';

function Attention({ count }: { count: number }) {
  if (count <= 0) return null;
  return <span className="text-2xs text-status-warning tabular-nums">{count} need{count === 1 ? 's' : ''} attention</span>;
}

function SiteHeading({ group }: { group: SiteGroup }) {
  return (
    <div className="flex items-baseline gap-3 pt-5 pb-1.5" data-testid="site-heading">
      <span className="text-xs font-mono text-text-primary">{group.siteId}</span>
      <span className="text-2xs text-text-quaternary tabular-nums">
        {group.fleets} fleet{group.fleets === 1 ? '' : 's'}
      </span>
      <Attention count={group.attention} />
    </div>
  );
}

function LineHeading({ group }: { group: LineGroup }) {
  return (
    <div className="flex items-baseline gap-3 pt-3 pb-1 pl-4 border-l-2 border-accent/30" data-testid="line-heading">
      <span className={`text-2xs ${group.line ? 'font-mono text-text-primary' : 'text-text-secondary'}`}>{group.line ?? SITE_WIDE}</span>
      <span className="text-2xs text-text-quaternary tabular-nums">
        {group.cells.length} cell{group.cells.length === 1 ? '' : 's'}
      </span>
      <Attention count={group.attention} />
    </div>
  );
}

/**
 * Every declared fleet across every site: searchable and paged on the server,
 * drawn as sites of production lines, each line its cells in stage order. A
 * fleet sits under every line its machines name.
 */
export function LinesPage() {
  const navigate = useNavigate();
  const { canAdminister } = useAccess();
  const canDeclare = canAdminister;
  const shell = useShellPanelOptional();
  const invalidate = useThrottledInvalidation('LIST');
  const { filters, setFilter, pagination } = useFilterParams({
    filters: { q: '', site: '', line: '', attention: '', sort: '' },
    pageSize: PAGE_SIZE,
  });
  const q = useDebouncedValue(filters.q);
  const attention = filters.attention === ATTENTION_ON;
  const sort = (SORT_OPTIONS.some((o) => o.value === filters.sort) ? filters.sort : DEFAULT_SORT) as LineSort;

  const params = useMemo(
    () => ({
      q: q || undefined, site: filters.site || undefined, machineLine: filters.line || undefined, attention: attention || undefined,
      sort, limit: pagination.pageSize, offset: pagination.offset,
    }),
    [q, filters.site, filters.line, attention, sort, pagination.pageSize, pagination.offset],
  );
  const { data, isLoading, error } = useLineIndex(params);
  useIndexRefresh();

  const refresh = useCallback(() => {
    invalidate([[MACHINE_LINE_INDEX_QUERY_KEY], [MACHINE_LINES_QUERY_KEY], [SETTINGS_QUERY_KEY]]);
  }, [invalidate]);

  // The shell's value changes whenever a panel opens; its setPanel and closePanel do not.
  const setPanel = shell?.setPanel;
  const closePanel = shell?.closePanel;
  const closeDeclare = useCallback(() => closePanel?.(DECLARE_PANEL_KEY), [closePanel]);
  const openDeclare = useCallback(
    (initial: LineIndexRow | null) => {
      setPanel?.(
        <LineDeclarePanel initial={initial} onClose={closeDeclare} onDone={refresh} />,
        { key: DECLARE_PANEL_KEY, width: DECLARE_PANEL_WIDTH },
      );
    },
    [setPanel, closeDeclare, refresh],
  );
  useEffect(() => () => closePanel?.(DECLARE_PANEL_KEY), [closePanel]);

  const columns = useMemo(() => lineColumns(canDeclare ? (row) => openDeclare(row) : null), [canDeclare, openDeclare]);
  // A chosen line shows only that line: its fleets' machines elsewhere stay out of view.
  const groups = useMemo(() => {
    const sites = data ? groupBySiteLine(data.lines) : [];
    return filters.line ? sites.map((site) => ({ ...site, lines: site.lines.filter((l) => l.line === filters.line) })) : sites;
  }, [data, filters.line]);
  const lineOptions = useMemo(() => {
    const lines = (data?.sites ?? []).filter((s) => !filters.site || s.siteId === filters.site).flatMap((s) => s.machineLines ?? []);
    return [...new Set(lines.map((l) => l.line))].sort().map((line) => ({ value: line, label: line }));
  }, [data, filters.site]);
  const total = data?.total ?? 0;
  const activeFilters = [filters.q, filters.site, filters.line, filters.attention].filter(Boolean).length;
  const emptyMessage = !data?.declared ? COPY.undeclared : activeFilters > 0 ? COPY.noMatch : COPY.none;
  const openRow = (row: LineIndexRow) => navigate(linePath(row));

  return (
    <div>
      <PageHeader title="Fleets" />
      <FilterBar
        activeFilterCount={activeFilters}
        actions={
          <>
            <span className="text-2xs text-text-quaternary tabular-nums whitespace-nowrap">
              {total} fleet{total === 1 ? '' : 's'}
            </span>
            {canDeclare && (
              <button type="button" onClick={() => openDeclare(null)} className="inline-flex items-center gap-1 text-2xs icon-link whitespace-nowrap">
                <Plus className="w-3 h-3" />
                Declare fleet
              </button>
            )}
          </>
        }
      >
        <FilterInput label="Search" value={filters.q} onChange={(v) => setFilter('q', v)} placeholder="site, fleet, machine, process, address" />
        <FilterSelect
          label="Site"
          value={filters.site}
          onChange={(v) => setFilter('site', v)}
          options={(data?.sites ?? []).map((s) => ({ value: s.siteId, label: `${s.siteId} · ${s.lines} fleet${s.lines === 1 ? '' : 's'}` }))}
          placeholder="every site"
        />
        {lineOptions.length > 0 && (
          <FilterSelect label="Line" value={filters.line} onChange={(v) => setFilter('line', v)} options={lineOptions} placeholder="every line" />
        )}
        <FilterSelect label="Order" value={sort} onChange={(v) => setFilter('sort', v)} options={SORT_OPTIONS} required />
        <button
          type="button"
          aria-pressed={attention}
          onClick={() => setFilter('attention', attention ? '' : ATTENTION_ON)}
          className={`self-start px-2 py-1 text-2xs rounded border transition-colors whitespace-nowrap ${
            attention ? 'border-status-warning text-status-warning' : 'border-surface-border text-text-secondary hover:text-text-primary'
          }`}
        >
          Needs attention
        </button>
      </FilterBar>

      {error && <p className="text-2xs text-status-error mb-4">{(error as Error).message}</p>}
      {isLoading ? (
        <p className="text-2xs text-text-tertiary italic">{COPY.loading}</p>
      ) : groups.length > 0 ? (
        groups.map((group) => (
          <section key={group.siteId} aria-label={group.siteId}>
            <SiteHeading group={group} />
            {group.lines.map((line) => (
              <section key={line.line ?? ''} aria-label={`${group.siteId} · ${line.line ?? SITE_WIDE}`} className="pl-3">
                <LineHeading group={line} />
                <DataTable columns={columns} data={line.cells} keyFn={(row) => `${row.siteId}/${row.lineId}`} onRowClick={openRow} layout="fixed" inline />
              </section>
            ))}
          </section>
        ))
      ) : (
        <DataTable
          columns={columns}
          data={data?.lines ?? []}
          keyFn={(row) => `${row.siteId}/${row.lineId}`}
          onRowClick={openRow}
          layout="fixed"
          emptyMessage={emptyMessage}
        />
      )}

      <StickyPagination
        page={pagination.page}
        totalPages={pagination.totalPages(total)}
        onPageChange={pagination.setPage}
        total={total}
        pageSize={pagination.pageSize}
        onPageSizeChange={pagination.setPageSize}
      />
    </div>
  );
}
