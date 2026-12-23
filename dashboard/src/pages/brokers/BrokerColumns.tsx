import { Link } from 'react-router-dom';
import { brokerRolePath, type BrokerStatus } from '../../api/brokers';
import type { Column } from '../../components/common/data/DataTable';
import { TimeAgo } from '../../components/common/display/TimeAgo';
import { BROKER_STATE_DOT, BROKER_STATE_LABEL, countsLine, failuresLine, isBackingOff, positionLine } from './broker-display';

const NONE = '—';

function When({ date }: { date: string | null }) {
  return date ? <TimeAgo date={date} className="text-2xs text-text-secondary" /> : <span className="text-2xs text-text-quaternary">{NONE}</span>;
}

export function brokerColumns(): Column<BrokerStatus>[] {
  return [
    {
      key: 'broker',
      label: 'Broker',
      priority: 1,
      render: (row) => (
        <span className="flex items-center gap-2 min-w-0">
          <span className={`w-2.5 h-2.5 rounded-full dot-ring shrink-0 ${BROKER_STATE_DOT[row.state]}`} title={BROKER_STATE_LABEL[row.state]} />
          <span className="min-w-0">
            <span className="block text-xs font-mono text-text-primary truncate" title={row.name}>{row.name}</span>
            {row.governs && (
              <Link
                to={`/fleets/${encodeURIComponent(row.governs.siteId)}/${encodeURIComponent(row.governs.fleetId)}`}
                className="block text-2xs text-accent hover:underline truncate"
                title={`Governs ${row.governs.siteId} · ${row.governs.fleetId}`}
              >
                governs {row.governs.siteId} · {row.governs.fleetId}
              </Link>
            )}
          </span>
        </span>
      ),
    },
    {
      key: 'state',
      label: 'State',
      className: 'w-28',
      priority: 1,
      render: (row) => (
        <span className={`text-2xs font-mono ${isBackingOff(row) ? 'text-status-warning' : 'text-text-primary'}`} title={BROKER_STATE_LABEL[row.state]}>
          {row.state}
        </span>
      ),
    },
    {
      key: 'roles',
      label: 'Queues',
      priority: 2,
      render: (row) =>
        row.roles.length ? (
          <span className="flex flex-wrap gap-x-3 gap-y-0.5 min-w-0">
            {row.roles.map((role) => (
              <Link key={role} to={brokerRolePath(role)} className="text-2xs font-mono text-accent hover:underline truncate max-w-full" title={role}>
                {role}
              </Link>
            ))}
          </span>
        ) : (
          <span className="text-2xs text-text-quaternary">{NONE}</span>
        ),
    },
    {
      key: 'lastPass',
      label: 'Last pass',
      className: 'w-32',
      priority: 2,
      render: (row) => (
        <span className="block min-w-0">
          <When date={row.last_pass_at} />
          {row.last_pass_at && row.last_woken_by && (
            <span className="block text-2xs font-mono text-text-tertiary truncate" title={`Woken by ${row.last_woken_by}`}>
              {row.last_woken_by}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'lastOk',
      label: 'Last good pass',
      className: 'w-32',
      priority: 2,
      render: (row) => <When date={row.last_ok_at} />,
    },
    {
      key: 'position',
      label: 'Position',
      priority: 2,
      render: (row) => {
        const line = positionLine(row.position);
        return <span className="text-2xs font-mono text-text-secondary truncate block" title={line}>{line || NONE}</span>;
      },
    },
    {
      key: 'counts',
      label: 'Last counts',
      priority: 2,
      render: (row) => {
        const line = countsLine(row.counts);
        return <span className="text-2xs font-mono text-text-secondary truncate block" title={line}>{line || NONE}</span>;
      },
    },
    {
      key: 'condition',
      label: 'Condition',
      priority: 2,
      render: (row) => {
        const failures = failuresLine(row);
        if (!failures) return <span className="text-2xs text-text-quaternary">ok</span>;
        const line = row.last_error ? `${failures} · ${row.last_error}` : failures;
        return <span className="text-2xs text-status-warning truncate block" title={line}>{line}</span>;
      },
    },
  ];
}
