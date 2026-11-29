import type { RetentionHealth, RetentionPolicy } from '../../../../api/retention';
import { formatCount, formatDurationCompact } from '../../../../lib/format';
import { formatBytes } from './helpers';
import { Band, Fact, Facts } from './layout';

const MB = 1024 * 1024;

/** The database's state at analysis time: engine backlog, replication, long transactions. */
export function HealthReport({ health, policy }: { health: RetentionHealth; policy: RetentionPolicy }) {
  const slots = health.replicationSlots;
  const longTx = health.longTransactions;
  const lagLimit = policy.guardrails.maxReplicationLagMb * MB;

  return (
    <Band title="Database health" aside={<span className="text-2xs text-text-tertiary">Postgres {health.serverVersion}</span>}>
      <div className="space-y-5">
        <Facts>
          <Fact label="Engine backlog" hint="Engine messages waiting to be processed.">
            {formatCount(health.backlog.engine)}
          </Fact>
          <Fact label="Worker backlog" hint="Worker messages waiting to be processed.">
            {formatCount(health.backlog.worker)}
          </Fact>
          <Fact label="Replication slots" hint={slots ? `A run pauses past ${formatBytes(lagLimit)} of lag.` : 'Slot lag is unreadable for this role.'}>
            {slots ? formatCount(slots.length) : '—'}
          </Fact>
          <Fact label="Long transactions" hint="Open longer than a minute. They hold back vacuum.">
            {longTx ? formatCount(longTx.length) : '—'}
          </Fact>
        </Facts>

        {slots && slots.length > 0 && (
          <ul className="divide-y divide-surface-border/40 text-xs">
            {slots.map((s) => {
              const over = s.lagBytes != null && s.lagBytes > lagLimit;
              return (
                <li key={s.name} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <span className="font-mono text-text-secondary">
                    {s.name}
                    <span className="ml-2 font-sans text-text-tertiary">{s.plugin ?? 'physical'} · {s.active ? 'active' : 'inactive'}</span>
                  </span>
                  <span className={`tabular-nums ${over ? 'text-status-warning' : 'text-text-primary'}`}>
                    {s.lagBytes != null ? `${formatBytes(s.lagBytes)} behind` : 'lag unreadable'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {longTx && longTx.length > 0 && (
          <ul className="divide-y divide-surface-border/40 text-xs">
            {longTx.map((t) => (
              <li key={t.pid} className="flex gap-3 py-1.5 min-w-0">
                <span className="tabular-nums text-text-secondary shrink-0">pid {t.pid}</span>
                <span className="tabular-nums text-text-primary shrink-0">{formatDurationCompact(t.seconds * 1000)}</span>
                <span className="font-mono text-text-tertiary truncate" title={t.query ?? ''}>{t.state ?? ''} {t.query ?? ''}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Band>
  );
}
