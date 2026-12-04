import { Pencil } from 'lucide-react';
import type { MachineIndexRow } from '../../api/machine-index';
import { JsonViewer } from '../../components/common/data/JsonViewer';
import { Band, Fact, Facts } from '../../components/common/layout/Band';

/** Identifiers and their values: mono keys, never small caps. */
function Dictionary({ entries }: { entries: Array<[string, string]> }) {
  return (
    <dl className="@container grid grid-cols-1 @dict-inline:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-xs">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="font-mono text-text-secondary truncate" title={k}>{k}</dt>
          <dd className="text-text-primary break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const shown = (v: unknown, unit = ''): string => (v === undefined || v === null || v === '' ? '—' : `${String(v)}${unit}`);

/** The machine as its fleet declares it: identity, capacity, recipes and attributes, then every field. */
export function DefinitionSection({ machine, onEdit }: { machine: MachineIndexRow; onEdit?: () => void }) {
  const def = machine.definition as Record<string, unknown>;
  const recipes = (def.recipes && typeof def.recipes === 'object' ? def.recipes : {}) as Record<string, string[]>;
  const attributes = Object.entries(machine.attributes);
  return (
    <section aria-label="Definition" className="space-y-6 animate-page-enter">
      <Band
        title="Machine"
        aside={onEdit && (
          <button type="button" onClick={onEdit} className="inline-flex items-center gap-1 text-2xs icon-link">
            <Pencil className="w-3 h-3" />
            Edit machine
          </button>
        )}
      >
        <Facts>
          <Fact label="Address"><span className="font-mono">{machine.address ?? machine.machineId}</span></Fact>
          <Fact label="Service">{machine.enabled ? 'in service' : 'out of service'}</Fact>
          <Fact label="Process"><span className="font-mono">{machine.process}</span></Fact>
          <Fact label="Queue"><span className="font-mono">{machine.role}</span></Fact>
        </Facts>
        <div className="mt-4">
          <Fact label="Description">{machine.description || '—'}</Fact>
        </div>
      </Band>

      <Band title="Capacity">
        <Facts>
          <Fact label="Queue depth">{shown(def.queueDepth ?? 'no limit')}</Fact>
          <Fact label="Cycle">{shown(def.cycleSec, ' s')}</Fact>
          <Fact label="Changeover">{shown(def.changeoverSec, ' s')}</Fact>
          <Fact label="Carrier"><span className="font-mono">{shown(def.carrier)}</span></Fact>
        </Facts>
      </Band>

      <Band title={`Recipes · ${Object.keys(recipes).length}`}>
        {Object.keys(recipes).length ? (
          <Dictionary entries={Object.entries(recipes).map(([id, versions]) => [id, `versions ${[versions].flat().join(' · ') || '—'}`])} />
        ) : <p className="text-xs text-text-tertiary">Recipes the machine runs appear here.</p>}
      </Band>

      <Band title={`Attributes · ${attributes.length}`}>
        {attributes.length ? (
          <Dictionary entries={attributes.map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)])} />
        ) : <p className="text-xs text-text-tertiary">Add attributes from Edit machine: a model, a bay, a nozzle.</p>}
      </Band>

      <JsonViewer data={machine.definition} label="Full definition" defaultCollapsed />
    </section>
  );
}
