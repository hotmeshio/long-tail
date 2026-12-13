import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import {
  MACHINE_INDEX_QUERY_KEY,
  MACHINE_TAGS_QUERY_KEY,
  NO_STATE,
  machinePath,
  parseTags,
  tagsText,
  useMachineIndex,
  useDeclaredFacets,
  useMachineTags,
  type MachineCounts,
  type MachineIndexRow,
  type MachineSort,
} from '../../api/machine-index';
import { MACHINE_LINE_INDEX_QUERY_KEY, MACHINE_LINES_QUERY_KEY, machineLinePattern, machineLogPattern } from '../../api/machines';
import { DataTable } from '../../components/common/data/DataTable';
import { FilterBar, FilterInput, FilterSelect } from '../../components/common/data/FilterBar';
import { StickyPagination } from '../../components/common/data/StickyPagination';
import { PageHeader } from '../../components/common/layout/PageHeader';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useEventSubscriptions } from '../../hooks/useEventContext';
import { useThrottledInvalidation } from '../../hooks/useEventHooks';
import { useAccess } from '../../hooks/useAccess';
import { useFilterParams } from '../../hooks/useFilterParams';
import { useShellPanelOptional } from '../../hooks/useShellPanel';
import { escalationChangeOf } from '../../lib/escalation-refresh';
import { escalationPattern } from '../../lib/events/subjects';
import { machineIndexAffected } from '../../lib/machine-refresh';
import type { NatsLTEvent } from '../../lib/nats/types';
import { DECLARE_PANEL_KEY, DECLARE_PANEL_WIDTH, LineDeclarePanel } from '../lines/LineDeclarePanel';
import { machineColumns, machineRowClass } from './MachineColumns';
import { TagChips, TagPicker } from './TagFilter';
import { groupMachines, machineSortOptions, stateOrder, type MachineGroup } from './machine-display';

const PAGE_SIZE = 100;
const DEFAULT_SORT: MachineSort = 'attention';
const ATTENTION_ON = 'true';

const COPY = {
  undeclared: 'Machines appear here once a fleet is added.',
  none: 'No machines yet. Add a fleet, then provision its machines from the fleet page.',
  noMatch: 'No machine matches.',
  loading: 'Loading machines…',
} as const;

/**
 * Every refresh goes through the shared scheduler (coalesced, floored, never
 * stacked on a fetch in flight). A fleet's change refetches the index and the
 * tags; a gateway's log refetches the index; an escalation refetches it only
 * when it can move the machines shown: a row that names a machine on a site
 * and fleet the tags allow.
 */
function useMachineRefresh(tags: Record<string, string>) {
  const invalidate = useThrottledInvalidation('LIST');
  const fleetPatterns = useMemo(() => [machineLinePattern()], []);
  const logPatterns = useMemo(() => [machineLogPattern()], []);
  const escalationPatterns = useMemo(() => [escalationPattern()], []);
  useEventSubscriptions(fleetPatterns, () => invalidate([[MACHINE_INDEX_QUERY_KEY], [MACHINE_TAGS_QUERY_KEY]]));
  useEventSubscriptions(logPatterns, () => invalidate([[MACHINE_INDEX_QUERY_KEY]]));
  const onEscalation = useCallback((event: NatsLTEvent) => {
    if (machineIndexAffected(escalationChangeOf(event), tags)) invalidate([[MACHINE_INDEX_QUERY_KEY]]);
  }, [invalidate, tags]);
  useEventSubscriptions(escalationPatterns, onEscalation);
}

/** Machines by twin state, each count a filter; then the machines that need someone, also a filter. */
function StateStrip({ counts, state, onState, attention, onAttention }: {
  counts: MachineCounts;
  state: string;
  onState: (state: string) => void;
  attention: boolean;
  onAttention: () => void;
}) {
  const chip = (key: string, label: string, n: number, pressed: boolean, onClick: () => void, tone = '') => (
    <button
      key={key}
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`inline-flex items-baseline gap-1.5 px-2 py-1 text-2xs rounded border transition-colors ${
        pressed ? 'border-accent text-accent' : `border-surface-border hover:text-text-primary ${tone || 'text-text-secondary'}`
      }`}
    >
      <span className="font-mono">{label}</span>
      <span className="tabular-nums">{n}</span>
    </button>
  );
  return (
    <div className="flex flex-wrap items-center gap-2 mb-3" role="group" aria-label="Machines by state">
      {stateOrder(counts.states).map(([key, n]) => chip(key, key === NO_STATE ? 'no twin' : key, n, state === key, () => onState(state === key ? '' : key)))}
      <span className="ml-2 inline-flex">
        {chip('attention', 'needs attention', counts.attention, attention, onAttention, counts.attention > 0 ? 'text-status-warning' : '')}
      </span>
      {counts.disabled > 0 && <span className="text-2xs text-text-tertiary tabular-nums">{counts.disabled} out of service</span>}
    </div>
  );
}

/** A band's title is its place: site, line, fleet. Its counts sit at the right. */
function GroupHeading({ group }: { group: MachineGroup }) {
  return (
    <div className="flex items-baseline gap-3" data-testid="machine-group">
      <span className="text-xs font-mono font-semibold text-text-primary min-w-0 truncate">
        {group.path.map((part, i) => (
          <Fragment key={i}>
            {i > 0 && <span className="px-2 font-normal text-text-quaternary" aria-hidden>|</span>}
            {part}
          </Fragment>
        ))}
      </span>
      <span className="ml-auto flex items-baseline gap-3 shrink-0">
        {group.attention > 0 && <span className="text-2xs text-status-warning tabular-nums">{group.attention} need{group.attention === 1 ? 's' : ''} attention</span>}
        <span className="text-2xs text-text-quaternary tabular-nums">
          {group.machines.length} machine{group.machines.length === 1 ? '' : 's'}
        </span>
      </span>
    </div>
  );
}

/**
 * Every machine, on every site: one table, grouped into fleet bands by
 * default, narrowed by any combination of tags (site, fleet, line, process or
 * any attribute), searched and paged on the server, live. Each row opens its
 * machine and its fleet.
 */
export function MachinesPage() {
  const navigate = useNavigate();
  const { canAdminister } = useAccess();
  const shell = useShellPanelOptional();
  const invalidate = useThrottledInvalidation('LIST');
  const { filters, setFilter, pagination } = useFilterParams({
    filters: { q: '', tags: '', state: '', attention: '', sort: '' },
    pageSize: PAGE_SIZE,
  });
  const q = useDebouncedValue(filters.q);
  const { data: facets = [] } = useDeclaredFacets();
  const sortOptions = useMemo(() => machineSortOptions(facets), [facets]);
  const sort = (sortOptions.some((o) => o.value === filters.sort) ? filters.sort : DEFAULT_SORT) as MachineSort;
  const attention = filters.attention === ATTENTION_ON;
  const tags = useMemo(() => parseTags(filters.tags), [filters.tags]);
  const setTags = useCallback((next: Record<string, string>) => setFilter('tags', tagsText(next)), [setFilter]);
  const addTag = useCallback((key: string, value: string) => setTags({ ...tags, [key]: value }), [setTags, tags]);
  const removeTag = useCallback((key: string) => setTags(Object.fromEntries(Object.entries(tags).filter(([k]) => k !== key))), [setTags, tags]);

  const params = useMemo(
    () => ({
      q: q || undefined, tags, state: filters.state || undefined,
      attention: attention || undefined, sort, limit: pagination.pageSize, offset: pagination.offset,
    }),
    [q, tags, filters.state, attention, sort, pagination.pageSize, pagination.offset],
  );
  const { data, isLoading, error } = useMachineIndex(params);
  const { data: known = {} } = useMachineTags();
  useMachineRefresh(tags);

  const groups = useMemo(() => (data ? groupMachines(data.machines, sort) : null), [data, sort]);
  const keyFn = useCallback((row: MachineIndexRow) => `${row.siteId}/${row.fleetId}/${row.machineId}`, []);
  const [openRows, setOpenRows] = useState<Set<string>>(() => new Set());
  const toggleRow = useCallback((row: MachineIndexRow) => setOpenRows((prev) => {
    const next = new Set(prev);
    const key = keyFn(row);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  }), [keyFn]);
  const groupedBy = groups ? sort : null;
  const columns = useMemo(
    () => machineColumns(groupedBy, { onTag: addTag, isOpen: (row) => openRows.has(keyFn(row)), onToggle: toggleRow }),
    [groupedBy, addTag, openRows, keyFn, toggleRow],
  );
  const bands = useMemo(
    () => groups?.map((group) => ({
      key: group.key,
      label: group.label,
      header: <GroupHeading group={group} />,
      rows: group.machines,
    })),
    [groups],
  );

  const refresh = useCallback(() => {
    invalidate([[MACHINE_INDEX_QUERY_KEY], [MACHINE_TAGS_QUERY_KEY], [MACHINE_LINE_INDEX_QUERY_KEY], [MACHINE_LINES_QUERY_KEY]]);
  }, [invalidate]);
  const setPanel = shell?.setPanel;
  const closePanel = shell?.closePanel;
  const closeDeclare = useCallback(() => closePanel?.(DECLARE_PANEL_KEY), [closePanel]);
  const openDeclare = useCallback(() => {
    setPanel?.(<LineDeclarePanel initial={null} onClose={closeDeclare} onDone={refresh} />, { key: DECLARE_PANEL_KEY, width: DECLARE_PANEL_WIDTH });
  }, [setPanel, closeDeclare, refresh]);
  useEffect(() => () => closePanel?.(DECLARE_PANEL_KEY), [closePanel]);

  const total = data?.total ?? 0;
  const activeFilters = [filters.q, filters.state, filters.attention].filter(Boolean).length + Object.keys(tags).length;
  const emptyMessage = data && !data.declared ? COPY.undeclared : activeFilters > 0 ? COPY.noMatch : COPY.none;
  const openRow = (row: MachineIndexRow) => navigate(machinePath(row));

  return (
    <div>
      <PageHeader title="Machines" />
      {data && (data.counts.total > 0 || attention || filters.state) && (
        <StateStrip
          counts={data.counts}
          state={filters.state}
          onState={(v) => setFilter('state', v)}
          attention={attention}
          onAttention={() => setFilter('attention', attention ? '' : ATTENTION_ON)}
        />
      )}
      <FilterBar
        activeFilterCount={activeFilters}
        actions={
          <>
            <span className="text-2xs text-text-quaternary tabular-nums whitespace-nowrap">{total} machine{total === 1 ? '' : 's'}</span>
            {canAdminister && (
              <button type="button" onClick={openDeclare} className="inline-flex items-center gap-1 text-2xs icon-link whitespace-nowrap">
                <Plus className="w-3 h-3" />
                Add fleet
              </button>
            )}
          </>
        }
      >
        <FilterSelect label="Group" value={sort} onChange={(v) => setFilter('sort', v)} options={sortOptions} required />
        <FilterInput label="Search" value={filters.q} onChange={(v) => setFilter('q', v)} placeholder="machine, address, any tag" />
        <TagPicker known={known} onAdd={addTag} />
      </FilterBar>
      <TagChips tags={tags} onRemove={removeTag} onClear={() => setTags({})} />

      {error && <p className="text-2xs text-status-error mb-4">{(error as Error).message}</p>}
      {isLoading ? (
        <p className="text-2xs text-text-tertiary italic">{COPY.loading}</p>
      ) : (
        <DataTable
          columns={columns}
          data={data?.machines ?? []}
          groups={bands && bands.length > 0 ? bands : undefined}
          keyFn={keyFn}
          onRowClick={openRow}
          rowClassName={machineRowClass}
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
