import { useMemo } from 'react';
import { BROKERS_QUERY_KEY, brokerPattern, useBrokers, type BrokerStatus } from '../../api/brokers';
import { DataTable } from '../../components/common/data/DataTable';
import { PageHeader } from '../../components/common/layout/PageHeader';
import { useEventSubscriptions } from '../../hooks/useEventContext';
import { useThrottledInvalidation } from '../../hooks/useEventHooks';
import { brokerColumns } from './BrokerColumns';
import { holdersOf, isBackingOff } from './broker-display';

const COPY = {
  none: 'Brokers appear here once a container holds the broker lock and reports a pass.',
  loading: 'Loading brokers…',
} as const;

/** The list refreshes when a broker reports, bounded by the summary tier. */
function useBrokerRefresh() {
  const invalidate = useThrottledInvalidation('SUMMARY');
  const patterns = useMemo(() => [brokerPattern()], []);
  useEventSubscriptions(patterns, () => invalidate([[BROKERS_QUERY_KEY]]));
}

/** How many brokers run, how many are backing off, and the container that runs them. */
function Summary({ brokers }: { brokers: BrokerStatus[] }) {
  const backingOff = brokers.filter(isBackingOff).length;
  const holders = holdersOf(brokers);
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mb-3" data-testid="broker-summary">
      <span className="text-2xs text-text-secondary tabular-nums">
        {brokers.length} broker{brokers.length === 1 ? '' : 's'}
      </span>
      {backingOff > 0 && <span className="text-2xs text-status-warning tabular-nums">{backingOff} backing off</span>}
      <span className="text-2xs text-text-tertiary truncate max-w-full" title={holders.join(', ')}>
        held by <span className="font-mono">{holders.join(', ')}</span>
      </span>
    </div>
  );
}

/**
 * Every declared broker as its holder last reported it: state, the queues it
 * works, its last pass and what that pass counted, live.
 */
export function BrokersPage() {
  const { data, isLoading, error } = useBrokers();
  useBrokerRefresh();
  const columns = useMemo(() => brokerColumns(), []);
  const brokers = data ?? [];

  return (
    <div>
      <PageHeader title="Brokers" />
      {brokers.length > 0 && <Summary brokers={brokers} />}
      {error && <p className="text-2xs text-status-error mb-4">{(error as Error).message}</p>}
      {isLoading ? (
        <p className="text-2xs text-text-tertiary italic">{COPY.loading}</p>
      ) : (
        <DataTable columns={columns} data={brokers} keyFn={(row) => row.name} layout="fixed" emptyMessage={COPY.none} />
      )}
    </div>
  );
}
