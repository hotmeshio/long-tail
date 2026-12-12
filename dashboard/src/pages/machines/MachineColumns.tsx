import { Link } from 'react-router-dom';
import { Cpu, Settings2, TriangleAlert } from 'lucide-react';
import { fleetPath, machinePath, type MachineIndexRow, type MachineSort } from '../../api/machine-index';
import type { Column } from '../../components/common/data/DataTable';
import { MACHINE_TONE_DOT, MACHINE_TONE_LABEL, conditionOf, machineTone } from './machine-display';

/** A machine that needs attention reads warm across its row. */
export const machineRowClass = (row: MachineIndexRow): string => (row.enabled && row.health.attention ? 'bg-status-warning/10' : '');

/** The column each grouping already names in its band, and so leaves out of the rows. */
const NAMED_BY_GROUP: Partial<Record<MachineSort, string>> = { fleet: 'fleet', state: 'state' };
/** The tag each grouping already names in its band, and so leaves out of a row's tags. */
const TAG_BY_GROUP: Partial<Record<MachineSort, string>> = { site: 'site', line: 'line', process: 'process' };

/** A machine's tags as a row shows them: its own tags, else the fields older servers send. */
export function rowTags(row: MachineIndexRow): Record<string, string> {
  if (row.tags) return row.tags;
  const attributes = Object.fromEntries(Object.entries(row.attributes ?? {}).map(([k, v]) => [k, String(v)]));
  return { site: row.siteId, ...(row.line ? { line: row.line } : {}), process: row.process, ...attributes };
}

/** The index columns; a grouped page leaves out what its bands already name. Clicking a tag adds it as a filter. */
export function machineColumns(groupedBy?: MachineSort | null, onTag?: (key: string, value: string) => void): Column<MachineIndexRow>[] {
  const named = groupedBy ? NAMED_BY_GROUP[groupedBy] : undefined;
  const hiddenTag = groupedBy ? TAG_BY_GROUP[groupedBy] : undefined;
  return allColumns(hiddenTag, onTag).filter((col) => col.key !== named);
}

function TagList({ tags, onTag }: { tags: Record<string, string>; onTag?: (key: string, value: string) => void }) {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5 min-w-0">
      {Object.entries(tags).map(([key, value]) => (
        <button
          key={key}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTag?.(key, value);
          }}
          className="text-2xs font-mono text-text-secondary hover:text-accent truncate max-w-full"
          title={`Filter by ${key} = ${value}`}
        >
          <span className="text-text-quaternary">{key}</span> {value}
        </button>
      ))}
    </span>
  );
}

function allColumns(hiddenTag: string | undefined, onTag?: (key: string, value: string) => void): Column<MachineIndexRow>[] {
  return [
    {
      key: 'machine',
      label: 'Machine',
      priority: 1,
      render: (row) => {
        const tone = machineTone(row);
        const condition = conditionOf(row);
        return (
          <span className="flex items-center gap-2 min-w-0">
            {tone === 'attention'
              ? (
                <span role="img" aria-label={condition || MACHINE_TONE_LABEL.attention} title={condition || MACHINE_TONE_LABEL.attention} className="inline-flex shrink-0">
                  <TriangleAlert className="w-3.5 h-3.5 text-status-warning" aria-hidden />
                </span>
              )
              : <span className={`w-2.5 h-2.5 rounded-full dot-ring shrink-0 ${MACHINE_TONE_DOT[tone]}`} title={MACHINE_TONE_LABEL[tone]} />}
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
        <span className="text-2xs font-mono text-text-primary">{row.state ?? ''}</span>
      ),
    },
    {
      key: 'condition',
      label: 'Condition',
      priority: 2,
      render: (row) => {
        const condition = conditionOf(row);
        return <span className="text-2xs text-status-warning truncate block" title={condition}>{condition}</span>;
      },
    },
    {
      key: 'tags',
      label: 'Tags',
      priority: 2,
      render: (row) => {
        const tags = Object.fromEntries(Object.entries(rowTags(row)).filter(([key]) => key !== hiddenTag));
        return <TagList tags={tags} onTag={onTag} />;
      },
    },
    {
      key: 'fleet',
      label: 'Fleet',
      className: 'w-32',
      showFrom: 'split',
      render: (row) => <span className="text-2xs font-mono text-text-secondary truncate block" title={`${row.siteId} · ${row.fleetId}`}>{row.fleetId}</span>,
    },
    {
      key: 'open',
      label: '',
      className: 'w-20',
      priority: 1,
      render: (row) => (
        <span className="flex items-center justify-end gap-3">
          <Link to={fleetPath(row)} onClick={(e) => e.stopPropagation()} className="icon-link" title={`Fleet ${row.fleetId}: its setup, governors and machines`} aria-label={`Open fleet ${row.fleetId}`}>
            <Settings2 className="w-3.5 h-3.5" />
          </Link>
          <Link to={machinePath(row)} onClick={(e) => e.stopPropagation()} className="icon-link" title={`${row.machineId}: now, history, wire and definition`} aria-label={`Open machine ${row.machineId}`}>
            <Cpu className="w-3.5 h-3.5" />
          </Link>
        </span>
      ),
    },
  ];
}
