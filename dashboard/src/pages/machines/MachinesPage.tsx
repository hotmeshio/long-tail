import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import {
  MACHINE_INDEX_QUERY_KEY,
  MACHINE_SORTS,
  MACHINE_TAGS_QUERY_KEY,
  NO_STATE,
  machinePath,
  parseTags,
  tagsText,
  useMachineIndex,
  useMachineTags,
  type MachineCounts,
  type MachineIndexRow,
  type MachineSort,
} from '../../api/machine-index';
import { useBrokers } from '../../api/brokers';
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
import { MACHINE_SORT_OPTIONS, groupMachines, stateOrder, type MachineGroup } from './machine-display';

const PAGE_SIZE = 100;
const DEFAULT_SORT: MachineSort = 'fleet';
const ATTENTION_ON = 'true';

const COPY = {
  undeclared: 'Machines appear here once a fleet is declared.',
  none: 'No machines yet. Declare a fleet to add them.',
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

function GroupHeading({ group, governors = [] }: { group: MachineGroup; governors?: string[] }) {
  return (
    <div className="flex items-baseline gap-3" data-testid="machine-group">
      <span className="text-xs font-mono text-text-primary">{group.label}</span>
      {governors.length > 0 && <span className="text-2xs text-text-tertiary">governed by <span className="font-mono">{governors.join(', ')}</span></span>}
      <span className="text-2xs text-text-quaternary tabular-nums">
        {group.machines.length} machine{group.machines.length === 1 ? '' : 's'}
      </span>
      {group.attention > 0 && <span className="text-2xs text-status-warning tabular-nums">{group.attention} need{group.attention === 1 ? 's' : ''} attention</span>}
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
  const sort = ((MACHINE_SORTS as readonly string[]).includes(filters.sort) ? filters.sort : DEFAULT_SORT) as MachineSort;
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
  // A band's governors come from the brokers' status rows, a small table, not from the fleet index's health counts.
  const { data: brokers = [] } = useBrokers();
  useMachineRefresh(tags);

  const governorsOf = useMemo(() => {
    const byFleet = new Map<string, string[]>();
    for (const broker of brokers) {
      if (!broker.governs) continue;
      const key = `${broker.governs.siteId}/${broker.governs.fleetId}`;
      byFleet.set(key, [...(byFleet.get(key) ?? []), broker.name]);
    }
    return byFleet;
  }, [brokers]);
  const groups = useMemo(() => (data ? groupMachines(data.machines, sort) : null), [data, sort]);
  const columns = useMemo(() => machineColumns(groups ? sort : null, addTag), [groups, sort, addTag]);
  const bands = useMemo(
    () => groups?.map((group) => ({
      key: group.key,
      label: group.label,
      header: <GroupHeading group={group} governors={sort === 'fleet' ? governorsOf.get(group.key) : undefined} />,
      rows: group.machines,
    })),
    [groups, sort, governorsOf],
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
  const keyFn = (row: MachineIndexRow) => `${row.siteId}/${row.fleetId}/${row.machineId}`;

  return (
    <div>
      <PageHeader title="Machines" />
      {data && data.counts.total > 0 && <StateStrip counts={data.counts} state={filters.state} onState={(v) => setFilter('state', v)} />}
      <FilterBar
        activeFilterCount={activeFilters}
        actions={
          <>
            <span className="text-2xs text-text-quaternary tabular-nums whitespace-nowrap">{total} machine{total === 1 ? '' : 's'}</span>
            {canAdminister && (
              <button type="button" onClick={openDeclare} className="inline-flex items-center gap-1 text-2xs icon-link whitespace-nowrap">
                <Plus className="w-3 h-3" />
                Declare fleet
              </button>
            )}
          </>
        }
      >
        <FilterInput label="Search" value={filters.q} onChange={(v) => setFilter('q', v)} placeholder="machine, address, any tag" />
        <TagPicker known={known} onAdd={addTag} />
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
