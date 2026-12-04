import { Link } from 'react-router-dom';
import { fleetPath, machinePath, type MachineIndexRow } from '../../api/machine-index';
import type { Column } from '../../components/common/data/DataTable';
import { MACHINE_TONE_DOT, MACHINE_TONE_LABEL, attributesLine, conditionOf, machineTone } from './machine-display';

function Count({ value, tone, title }: { value: number; tone?: string; title: string }) {
  return (
    <span className={`tabular-nums ${value > 0 ? tone ?? 'text-text-primary' : 'text-text-quaternary'}`} title={title}>
      {value}
    </span>
  );
}

export function machineColumns(): Column<MachineIndexRow>[] {
  return [
    {
      key: 'machine',
      label: 'Machine',
      priority: 1,
      render: (row) => {
        const tone = machineTone(row);
        return (
          <span className="flex items-center gap-2 min-w-0">
            <span className={`w-2.5 h-2.5 rounded-full dot-ring shrink-0 ${MACHINE_TONE_DOT[tone]}`} title={MACHINE_TONE_LABEL[tone]} />
            <Link to={machinePath(row)} className="text-xs font-mono text-accent hover:underline truncate" title={row.description || row.machineId}>
              {row.machineId}
            </Link>
          </span>
        );
      },
    },
    {
      key: 'state',
      label: 'State',
      className: 'w-28',
      priority: 1,
      render: (row) => (
        <span className={`text-2xs font-mono ${row.state ? 'text-text-primary' : 'text-text-quaternary'}`}>{row.state ?? '—'}</span>
      ),
    },
    {
      key: 'condition',
      label: 'Condition',
      priority: 2,
      render: (row) => {
        const condition = conditionOf(row);
        return <span className={`text-2xs ${condition ? 'text-status-warning' : 'text-text-quaternary'}`}>{condition || 'ok'}</span>;
      },
    },
    {
      key: 'job',
      label: 'Job',
      className: 'w-36',
      priority: 2,
      render: (row) => <span className="text-2xs font-mono text-text-secondary truncate block" title={row.job ?? ''}>{row.job ?? '—'}</span>,
    },
    {
      key: 'work',
      label: 'Holds · waiting',
      className: 'w-36 text-right pr-4',
      render: (row) => (
        <span className="text-2xs">
          <Count value={row.health.working} title="Handoffs it holds" /> · <Count value={row.health.waiting} title="Handoffs waiting for it" />
        </span>
      ),
    },
    {
      key: 'fleet',
      label: 'Fleet',
      className: 'w-36',
      showFrom: 'split',
      render: (row) => (
        <Link
          to={fleetPath(row)}
          onClick={(e) => e.stopPropagation()}
          className="text-2xs font-mono text-text-tertiary hover:underline truncate block"
          title={`${row.siteId} · ${row.fleetId}`}
        >
          {row.siteId} · {row.fleetId}
        </Link>
      ),
    },
    {
      key: 'process',
      label: 'Process',
      className: 'w-24',
      showFrom: 'split',
      render: (row) => <span className="text-2xs font-mono text-text-tertiary">{row.process}</span>,
    },
    {
      key: 'attributes',
      label: 'Attributes',
      showFrom: 'wall',
      priority: 3,
      render: (row) => {
        const line = attributesLine(row.attributes);
        return <span className="text-2xs text-text-tertiary truncate block" title={line}>{line || '—'}</span>;
      },
    },
  ];
}
