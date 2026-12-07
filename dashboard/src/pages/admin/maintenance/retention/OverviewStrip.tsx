import type { RetentionOverviewResponse, RetentionPolicy, RetentionTargetOverview } from '../../../../api/retention';
import { DateValue } from '../../../../components/common/display/DateValue';
import { FigureTile } from '../../../../components/common/display/FigureTile';
import { formatCount, formatCountCompact } from '../../../../lib/format';
import { TARGET_ORDER, formatBytes, formatBytesCompact, formatInstant, percentOf } from './helpers';
import { TARGET_SHORT, TARGET_TINY } from './summary';

function sum(target: RetentionTargetOverview, key: 'totalBytes' | 'deadRows') {
  return target.tables.reduce((total, t) => total + t[key], 0);
}

/** The target whose table holds every app's rows. */
const SHARED_TABLE_TARGET = 'escalations';

function TargetTile({ target, label }: { target: RetentionTargetOverview; label: string }) {
  const rowsText = `${formatCountCompact(target.tables[0]?.liveRows ?? 0)} rows`;
  const [main, attributes] = target.tables;
  const rows = attributes
    ? `${formatCountCompact(main?.liveRows ?? 0)} rows · ${formatCountCompact(attributes.liveRows)} attributes`
    : `${formatCountCompact(main?.liveRows ?? 0)} rows`;
  return (
    <FigureTile
      accent
      label={label}
      short={TARGET_SHORT[target.target]}
      tiny={TARGET_TINY[target.target]}
      value={formatBytes(sum(target, 'totalBytes'))}
      compactValue={formatBytesCompact(sum(target, 'totalBytes'))}
      title={`${label}: ${rowsText}, ${formatCount(sum(target, 'deadRows'))} dead rows awaiting vacuum${target.target === SHARED_TABLE_TARGET ? '. Every app shares this table.' : ''}`}
      lines={[
        rows,
        target.oldest
          ? <>Oldest <DateValue date={target.oldest} format="relative" className="font-medium !text-inherit" /></>
          : 'Empty',
      ]}
    />
  );
}

/** Always-visible figures: the three tables, then the session and schedules. */
export function OverviewStrip({ data, policy, onOpenActive }: {
  data: RetentionOverviewResponse | undefined;
  policy: RetentionPolicy;
  onOpenActive: () => void;
}) {
  if (!data) {
    return <div className="h-24 bg-surface-sunken/40 animate-pulse" aria-label="Loading table overview" />;
  }
  const { overview, active, schedules } = data;
  const targets = TARGET_ORDER
    .map((t) => overview.targets.find((o) => o.target === t))
    .filter((t): t is RetentionTargetOverview => !!t);
  const backlog = overview.backlog.engine + overview.backlog.worker;

  const sessionValue = active ? (
    <button type="button" onClick={onOpenActive} className="text-accent hover:underline">
      {Math.round(percentOf(active.totals.deleted, active.totals.planned))}% {active.status}
    </button>
  ) : 'Idle';
  const sessionCompact = active ? `${Math.round(percentOf(active.totals.deleted, active.totals.planned))}%` : 'Idle';

  return (
    <section aria-label="Table overview" className="@container">
      {/* Always one row of five: the treatment shrinks with the container, the row never wraps. */}
      <div className="grid grid-cols-5 gap-1 @grp-cols:gap-1.5 @dict-pairs:gap-2 @wall:gap-3">
        {targets.map((t) => (
          <TargetTile key={t.target} target={t} label={policy.targets.find((p) => p.target === t.target)?.label ?? t.target} />
        ))}
        <FigureTile
          label="Session"
          short="Session"
          tiny="Sess"
          value={sessionValue}
          compactValue={sessionCompact}
          title={`Backlog: ${formatCount(overview.backlog.engine)} engine, ${formatCount(overview.backlog.worker)} worker messages waiting`}
          lines={[
            schedules.total === 0
              ? '0 schedules'
              : `${formatCount(schedules.enabled)} of ${formatCount(schedules.total)} schedules on`,
            schedules.nextRunAt
              ? `Next ${formatInstant(schedules.nextRunAt)}`
              : backlog > 0 ? `Backlog ${formatCount(backlog)}` : 'Backlog clear',
          ]}
        />
      </div>
    </section>
  );
}
