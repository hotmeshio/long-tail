import type { RetentionTableStats } from '../../../../api/retention';
import { formatCount, formatTimeAgo } from '../../../../lib/format';
import { formatBytes } from './helpers';
import { Fact, Facts } from './layout';

/** Storage figures for each table a target touches, one dictionary per table. */
export function TableStats({ tables }: { tables: RetentionTableStats[] }) {
  if (tables.length === 0) return null;
  return (
    <div className="space-y-4">
      {tables.map((t) => (
        <div key={t.table}>
          <p className="text-xs font-mono text-text-secondary mb-2">{t.table}</p>
          <Facts>
            <Fact label="Live rows">{formatCount(t.liveRows)}</Fact>
            <Fact label="Dead rows">{formatCount(t.deadRows)}</Fact>
            <Fact label="Size">
              {formatBytes(t.totalBytes)}
              <span className="text-2xs text-text-tertiary ml-1.5">{formatBytes(t.indexBytes)} index</span>
            </Fact>
            <Fact label="Last autovacuum">{t.lastAutovacuum ? formatTimeAgo(t.lastAutovacuum) : 'Pending'}</Fact>
          </Facts>
        </div>
      ))}
    </div>
  );
}
