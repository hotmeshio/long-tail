import { useState } from 'react';
import { formatCount, formatCountCompact } from '../../../../lib/format';

const CHART_HEIGHT_PX = 112;

function formatBucket(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
}

/** Eligible rows over time: one column per bucket, with a table view. */
export function RetentionHistogram({ buckets, noun }: {
  buckets: Array<{ bucket: string; count: number }>;
  noun: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  if (buckets.length === 0) return null;

  const max = Math.max(...buckets.map((b) => b.count), 1);
  const peakIndex = buckets.findIndex((b) => b.count === max);
  const active = hover != null ? buckets[hover] : null;

  return (
    <figure className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <figcaption className="text-xs text-text-secondary">Eligible {noun} by week</figcaption>
        <button type="button" className="text-2xs text-accent hover:underline" onClick={() => setAsTable((v) => !v)}>
          {asTable ? 'Show chart' : 'Show table'}
        </button>
      </div>

      {asTable ? (
        <table className="w-full table-fixed text-xs">
          <thead>
            <tr className="text-left text-text-tertiary">
              <th className="font-normal py-1">Week of</th>
              <th className="font-normal py-1 text-right">Rows</th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((b) => (
              <tr key={b.bucket} className="border-t border-surface-border/40">
                <td className="py-1 text-text-secondary">{formatBucket(b.bucket)}</td>
                <td className="py-1 text-right tabular-nums text-text-primary">{formatCount(b.count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative">
          <div className="h-5 text-2xs text-text-secondary tabular-nums" aria-live="polite">
            {active ? `${formatBucket(active.bucket)} · ${formatCount(active.count)} ${noun}` : ''}
          </div>
          <div
            className="flex items-end gap-[2px] border-b border-surface-border"
            style={{ height: CHART_HEIGHT_PX }}
            onMouseLeave={() => setHover(null)}
          >
            {buckets.map((b, i) => {
              const h = Math.max(2, Math.round((b.count / max) * (CHART_HEIGHT_PX - 16)));
              return (
                <div key={b.bucket} className="relative flex-1 min-w-0 h-full flex items-end justify-center">
                  {i === peakIndex && (
                    <span
                      className="absolute text-2xs text-text-secondary tabular-nums pointer-events-none"
                      style={{ bottom: h + 2 }}
                    >
                      {formatCountCompact(b.count)}
                    </span>
                  )}
                  <div
                    role="img"
                    tabIndex={0}
                    aria-label={`Week of ${formatBucket(b.bucket)}: ${formatCount(b.count)} ${noun}`}
                    onMouseEnter={() => setHover(i)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                    className={`w-full max-w-6 rounded-t transition-opacity focus:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                      hover == null || hover === i ? 'bg-accent' : 'bg-accent/40'
                    }`}
                    style={{ height: h }}
                  />
                </div>
              );
            })}
          </div>
          <div className="flex justify-between text-2xs text-text-tertiary mt-1">
            <span>{formatBucket(buckets[0].bucket)}</span>
            {buckets.length > 1 && <span>{formatBucket(buckets[buckets.length - 1].bucket)}</span>}
          </div>
        </div>
      )}
    </figure>
  );
}
