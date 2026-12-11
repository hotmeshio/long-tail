import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MACHINE_INDEX_QUERY_KEY,
  MACHINE_SORTS,
  NO_STATE,
  machinePath,
  useMachineIndex,
  type MachineCounts,
  type MachineIndexRow,
  type MachineSort,
} from '../../api/machine-index';
import { machineLinePattern, machineLogPattern, useLines } from '../../api/machines';
import { DataTable } from '../../components/common/data/DataTable';
import { FilterBar, FilterInput, FilterSelect } from '../../components/common/data/FilterBar';
import { StickyPagination } from '../../components/common/data/StickyPagination';
import { PageHeader } from '../../components/common/layout/PageHeader';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useEventSubscriptions } from '../../hooks/useEventContext';
import { useThrottledInvalidation } from '../../hooks/useEventHooks';
import { useFilterParams } from '../../hooks/useFilterParams';
import { escalationPattern } from '../../lib/events/subjects';
import { machineColumns } from './MachineColumns';
import { MACHINE_SORT_OPTIONS, groupMachines, stateOrder, type MachineGroup } from './machine-display';

const PAGE_SIZE = 100;
const DEFAULT_SORT: MachineSort = 'fleet';
const ATTENTION_ON = 'true';

const COPY = {
  undeclared: 'Machines appear here once a fleet is declared.',
  none: 'No machines yet. Declare a fleet on the Fleets page.',
  noMatch: 'No machine matches.',
  loading: 'Loading machines…',
} as const;

/** The index refreshes when a fleet changes, a gateway logs, or any escalation moves. */
function useMachineRefresh() {
  const invalidate = useThrottledInvalidation('LIST');
  const patterns = useMemo(() => [machineLinePattern(), machineLogPattern(), escalationPattern()], []);
  useEventSubscriptions(patterns, () => invalidate([[MACHINE_INDEX_QUERY_KEY]]));
}

/** Machines by twin state, each count a filter; then the conditions that need someone. */
function StateStrip({ counts, state, onState }: { counts: MachineCounts; state: string; onState: (state: string) => void }) {
  const chip = (key: string, label: string, n: number, tone = '') => (
    <button
      key={key}
      type="button"
      aria-pressed={state === key}
      onClick={() => onState(state === key ? '' : key)}
      className={`inline-flex items-baseline gap-1.5 px-2 py-1 text-2xs rounded border transition-colors ${
        state === key ? 'border-accent text-accent' : `border-surface-border hover:text-text-primary ${tone || 'text-text-secondary'}`
      }`}
    >
      <span className="font-mono">{label}</span>
      <span className="tabular-nums">{n}</span>
    </button>
  );
  return (
    <div className="flex flex-wrap items-center gap-2 mb-3" role="group" aria-label="Machines by state">
      {stateOrder(counts.states).map(([key, n]) => chip(key, key === NO_STATE ? 'no twin' : key, n))}
      {counts.attention > 0 && (
        <span className="text-2xs text-status-warning tabular-nums ml-2">
          {counts.attention} need{counts.attention === 1 ? 's' : ''} attention
        </span>
      )}
      {counts.disabled > 0 && <span className="text-2xs text-text-tertiary tabular-nums">{counts.disabled} out of service</span>}
    </div>
  );
}

function GroupHeading({ group }: { group: MachineGroup }) {
  return (
    <div className="flex items-baseline gap-3 pt-5 pb-1.5" data-testid="machine-group">
      <span className="text-xs font-mono text-text-primary">{group.label}</span>
      <span className="text-2xs text-text-quaternary tabular-nums">
        {group.machines.length} machine{group.machines.length === 1 ? '' : 's'}
      </span>
      {group.attention > 0 && <span className="text-2xs text-status-warning tabular-nums">{group.attention} need{group.attention === 1 ? 's' : ''} attention</span>}
    </div>
  );
}

/**
 * Every machine in every fleet: its twin state, its condition and its work,
 * grouped by fleet, process or state, searched and paged on the server, live.
 */
export function MachinesPage() {
  const navigate = useNavigate();
  const { filters, setFilter, pagination } = useFilterParams({
    filters: { q: '', fleet: '', line: '', process: '', state: '', attention: '', sort: '' },
    pageSize: PAGE_SIZE,
  });
  const q = useDebouncedValue(filters.q);
  const sort = ((MACHINE_SORTS as readonly string[]).includes(filters.sort) ? filters.sort : DEFAULT_SORT) as MachineSort;
  const attention = filters.attention === ATTENTION_ON;
  const [site, fleet] = filters.fleet ? filters.fleet.split('/') : [undefined, undefined];

  const params = useMemo(
    () => ({
      q: q || undefined, site, fleet, line: filters.line || undefined, process: filters.process || undefined, state: filters.state || undefined,
      attention: attention || undefined, sort, limit: pagination.pageSize, offset: pagination.offset,
    }),
    [q, site, fleet, filters.line, filters.process, filters.state, attention, sort, pagination.pageSize, pagination.offset],
  );
  const { data, isLoading, error } = useMachineIndex(params);
  const { data: fleets = [] } = useLines();
  useMachineRefresh();

  const fleetOptions = useMemo(
    () => fleets.map((f) => ({ value: `${f.siteId}/${f.lineId}`, label: `${f.siteId} · ${f.lineId} · ${f.machines.length}` })),
    [fleets],
  );
  const lineOptions = useMemo(
    () => [...new Set(fleets.flatMap((f) => f.machines.flatMap((m) => (m.line ? [m.line] : []))))].sort().map((l) => ({ value: l, label: l })),
    [fleets],
  );
  const processOptions = useMemo(
    () => [...new Set(fleets.flatMap((f) => f.machines.map((m) => m.process)))].sort().map((p) => ({ value: p, label: p })),
    [fleets],
  );
  const columns = useMemo(() => machineColumns(), []);
  const groups = useMemo(() => (!q && data ? groupMachines(data.machines, sort) : null), [q, data, sort]);
  const total = data?.total ?? 0;
  const activeFilters = [filters.q, filters.fleet, filters.line, filters.process, filters.state, filters.attention].filter(Boolean).length;
  const emptyMessage = data && !data.declared ? COPY.undeclared : activeFilters > 0 ? COPY.noMatch : COPY.none;
  const openRow = (row: MachineIndexRow) => navigate(machinePath(row));
  const keyFn = (row: MachineIndexRow) => `${row.siteId}/${row.fleetId}/${row.machineId}`;

  return (
    <div>
      <PageHeader title="Machines" />
      {data && data.counts.total > 0 && <StateStrip counts={data.counts} state={filters.state} onState={(v) => setFilter('state', v)} />}
      <FilterBar
        activeFilterCount={activeFilters}
        actions={<span className="text-2xs text-text-quaternary tabular-nums whitespace-nowrap">{total} machine{total === 1 ? '' : 's'}</span>}
      >
        <FilterInput label="Search" value={filters.q} onChange={(v) => setFilter('q', v)} placeholder="machine, address, attribute" />
        <FilterSelect label="Fleet" value={filters.fleet} onChange={(v) => setFilter('fleet', v)} options={fleetOptions} placeholder="every fleet" />
        {lineOptions.length > 0 && (
          <FilterSelect label="Line" value={filters.line} onChange={(v) => setFilter('line', v)} options={lineOptions} placeholder="every line" />
        )}
        <FilterSelect label="Process" value={filters.process} onChange={(v) => setFilter('process', v)} options={processOptions} placeholder="every process" />
        <FilterSelect label="Group" value={sort} onChange={(v) => setFilter('sort', v)} options={MACHINE_SORT_OPTIONS} required />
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
      ) : groups && groups.length > 0 ? (
        groups.map((group) => (
          <section key={group.key} aria-label={group.label}>
            <GroupHeading group={group} />
            <DataTable columns={columns} data={group.machines} keyFn={keyFn} onRowClick={openRow} layout="fixed" inline />
          </section>
        ))
      ) : (
        <DataTable columns={columns} data={data?.machines ?? []} keyFn={keyFn} onRowClick={openRow} layout="fixed" emptyMessage={emptyMessage} />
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
