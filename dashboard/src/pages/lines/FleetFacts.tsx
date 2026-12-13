import { Link } from 'react-router-dom';
import { machinesWithTag } from '../../api/machine-index';
import type { LineIndexRow, LineSummaryMachine } from '../../api/machines';

/** The tags a fleet's machines carry, each value once: lines, processes and the like. */
export function fleetTags(machines: LineSummaryMachine[]): Array<[string, string]> {
  const seen = new Map<string, Set<string>>();
  const note = (key: string, value: string | undefined) => value && seen.set(key, (seen.get(key) ?? new Set()).add(value));
  for (const m of machines) {
    note('line', m.line);
    note('process', m.process);
  }
  return [...seen.entries()].flatMap(([key, values]) => [...values].sort().map((value) => [key, value] as [string, string]));
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="flex items-baseline gap-1.5 min-w-0">
      <span className="text-2xs text-text-tertiary">{label}</span>
      <span className="text-2xs font-mono text-text-primary truncate">{children}</span>
    </span>
  );
}

/**
 * What the fleet is: its site, where it stands on its line, the brokers that
 * govern it, the tags its machines carry (each a link to Machines filtered on
 * it), and the version of its definition.
 */
export function FleetFacts({ siteId, row, machines, onEdit }: {
  siteId: string;
  row: LineIndexRow | undefined;
  machines: LineSummaryMachine[];
  onEdit?: () => void;
}) {
  const tags = fleetTags(machines);
  return (
    <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 mb-4" role="group" aria-label="Fleet facts">
      <Fact label="site"><Link to={machinesWithTag('site', siteId)} className="hover:text-accent">{siteId}</Link></Fact>
      {row?.stage != null && <Fact label="stage">{row.stage}</Fact>}
      {(row?.governors?.length ?? 0) > 0 && (
        <Fact label="governed by"><Link to="/brokers" className="hover:text-accent">{row!.governors!.join(', ')}</Link></Fact>
      )}
      {tags.length > 0 && (
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          {tags.map(([key, value]) => (
            <Link key={`${key}=${value}`} to={machinesWithTag(key, value)} className="text-2xs font-mono text-text-secondary hover:text-accent" title={`Machines with ${key} = ${value}`}>
              <span className="text-text-quaternary">{key}</span> {value}
            </Link>
          ))}
        </span>
      )}
      {row && <Fact label="definition">{row.source} · v{row.version}</Fact>}
      {onEdit && row && (
        <button type="button" onClick={onEdit} className="text-2xs icon-link">Edit fleet</button>
      )}
    </div>
  );
}
