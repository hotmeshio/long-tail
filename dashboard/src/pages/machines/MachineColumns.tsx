import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { Cpu, Settings2, TriangleAlert } from 'lucide-react';
import { fleetPath, machinePath, tagOfSort, type MachineIndexRow, type MachineSort } from '../../api/machine-index';
import type { Column } from '../../components/common/data/DataTable';
import { MACHINE_TONE_DOT, MACHINE_TONE_LABEL, conditionOf, machineTone } from './machine-display';

/** A machine that needs attention reads warm across its row. */
export const machineRowClass = (row: MachineIndexRow): string => (row.enabled && row.health.attention ? 'bg-status-warning/10' : '');

/** The column each grouping already names in its band, and so leaves out of the rows. */
const NAMED_BY_GROUP: Partial<Record<MachineSort, string>> = { fleet: 'fleet', state: 'state' };
/** The tags each grouping already names in its band, and so leaves out of a row's tags. */
const TAGS_BY_GROUP: Partial<Record<MachineSort, string[]>> = { fleet: ['site', 'line'], site: ['site'], line: ['line'], process: ['process'] };

/** A machine's tags as a row shows them: its own tags, else the fields older servers send. */
export function rowTags(row: MachineIndexRow): Record<string, string> {
  if (row.tags) return row.tags;
  const attributes = Object.fromEntries(Object.entries(row.attributes ?? {}).map(([k, v]) => [k, String(v)]));
  return { site: row.siteId, ...(row.line ? { line: row.line } : {}), process: row.process, ...attributes };
}

/** How many tags a row shows before it offers the rest. */
export const INLINE_TAGS = 3;

/** What the columns call back to: a tag clicked becomes a filter; a row's tags open beneath it. */
export interface MachineColumnHandlers {
  onTag?: (key: string, value: string) => void;
  isOpen?: (row: MachineIndexRow) => boolean;
  onToggle?: (row: MachineIndexRow) => void;
}

/** The tags a row shows, less the one its band already names. */
export function shownTags(row: MachineIndexRow, groupedBy?: MachineSort | null): [string, string][] {
  const tag = groupedBy ? tagOfSort(groupedBy) : null;
  const hidden = tag ? [tag] : (groupedBy && TAGS_BY_GROUP[groupedBy]) || [];
  return Object.entries(rowTags(row)).filter(([key]) => !hidden.includes(key));
}

/** The index columns; a grouped page leaves out what its bands already name. */
export function machineColumns(groupedBy?: MachineSort | null, handlers: MachineColumnHandlers = {}): Column<MachineIndexRow>[] {
  const named = groupedBy ? NAMED_BY_GROUP[groupedBy] : undefined;
  return allColumns(groupedBy, handlers).filter((col) => col.key !== named);
}

function TagButton({ name, value, onTag, bare }: { name: string; value: string; onTag?: (key: string, value: string) => void; bare?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onTag?.(name, value);
      }}
      className="text-2xs font-mono text-text-secondary hover:text-accent truncate max-w-full text-left whitespace-nowrap"
      title={`Filter by ${name} = ${value}`}
    >
      {bare ? value : <><span className="text-text-quaternary">{name}</span> {value}</>}
    </button>
  );
}

/** The first few tags on one line, then a count that opens the cell into every tag as a two-column list. */
function TagLine({ row, tags, handlers }: { row: MachineIndexRow; tags: [string, string][]; handlers: MachineColumnHandlers }) {
  // One tag past the limit shows itself rather than a link to it.
  const inline = tags.length === INLINE_TAGS + 1 ? tags.length : INLINE_TAGS;
  const rest = tags.length - inline;
  const open = rest > 0 && (handlers.isOpen?.(row) ?? false);
  const toggle = rest > 0 && handlers.onToggle && (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        handlers.onToggle?.(row);
      }}
      aria-expanded={open}
      aria-label={open ? `Hide ${row.machineId}'s tags` : `Show all ${tags.length} of ${row.machineId}'s tags`}
      className="text-2xs icon-link tabular-nums whitespace-nowrap"
    >
      {open ? 'less' : `+${rest} more`}
    </button>
  );
  if (open) {
    return (
      <span className="block min-w-0">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5" data-testid="machine-tags">
          {tags.map(([key, value]) => (
            <Fragment key={key}>
              <dt className="text-2xs font-mono text-text-quaternary">{key}</dt>
              <dd className="min-w-0"><TagButton name={key} value={value} onTag={handlers.onTag} bare /></dd>
            </Fragment>
          ))}
        </dl>
        {toggle}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
      {tags.slice(0, inline).map(([key, value]) => <TagButton key={key} name={key} value={value} onTag={handlers.onTag} />)}
      {toggle}
    </span>
  );
}

function allColumns(groupedBy: MachineSort | null | undefined, handlers: MachineColumnHandlers): Column<MachineIndexRow>[] {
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
      className: 'w-36',
      priority: 1,
      render: (row) => {
        const condition = conditionOf(row);
        return (
          <span className="block min-w-0">
            <span className="block text-2xs font-mono text-text-primary">{row.state ?? ''}</span>
            {condition && <span className="block text-2xs text-status-warning truncate" title={condition}>{condition}</span>}
          </span>
        );
      },
    },
    {
      key: 'tags',
      label: 'Tags',
      priority: 2,
      render: (row) => <TagLine row={row} tags={shownTags(row, groupedBy)} handlers={handlers} />,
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
