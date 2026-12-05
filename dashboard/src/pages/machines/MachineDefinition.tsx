import type { ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import type { MachineIndexRow } from '../../api/machine-index';
import { JsonViewer } from '../../components/common/data/JsonViewer';
import { Band } from '../../components/common/layout/Band';
import { SectionLabel } from '../../components/common/layout/SectionLabel';
import { DEFINITION_GROUPS, shownFields } from './definition-fields';

const ROW = 'grid grid-cols-1 @dict-pairs:grid-cols-[minmax(0,10rem)_minmax(0,12rem)_minmax(0,1fr)] gap-x-6 gap-y-0.5 py-1.5 text-xs items-baseline';

function Row({ name, value, purpose }: { name: string; value: ReactNode; purpose: ReactNode }) {
  return (
    <li className={ROW}>
      <code className="font-mono text-text-secondary truncate" title={name}>{name}</code>
      <span className="text-text-primary break-words">{value}</span>
      <span className="text-text-tertiary">{purpose}</span>
    </li>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <SectionLabel className="mb-1">{title}</SectionLabel>
      <ul className="@container divide-y divide-surface-border/50">{children}</ul>
    </div>
  );
}

const unset = (fallback: string) => <span className="text-text-tertiary">{fallback} <span className="text-2xs">(default)</span></span>;
const scalar = (v: unknown) => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));

/** The machine as its fleet declares it: each field, its value and what it does, beside the JSON itself. */
export function DefinitionSection({ machine, onEdit }: { machine: MachineIndexRow; onEdit?: () => void }) {
  const def = machine.definition as Record<string, unknown>;
  const recipes = Object.entries((def.recipes && typeof def.recipes === 'object' ? def.recipes : {}) as Record<string, string[]>);
  const faults = Object.entries((def.faults && typeof def.faults === 'object' ? def.faults : {}) as Record<string, string>);
  const attributes = Object.entries(machine.attributes);
  return (
    <section aria-label="Definition" className="@container animate-page-enter">
      <div className="grid grid-cols-1 @wall:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-6 items-start">
        <Band
          title="What each field does"
          aside={onEdit && (
            <button type="button" onClick={onEdit} className="inline-flex items-center gap-1 text-2xs icon-link">
              <Pencil className="w-3 h-3" />
              Edit machine
            </button>
          )}
        >
          <div className="space-y-5">
            {DEFINITION_GROUPS.map((group) => {
              const fields = shownFields(group, def);
              if (!fields.length) return null;
              return (
                <Group key={group.title} title={group.title}>
                  {fields.map((f) => (
                    <Row key={f.key} name={f.key} value={f.value ?? unset(f.fallback!)} purpose={f.purpose} />
                  ))}
                </Group>
              );
            })}

            <Group title={`Recipes it holds · ${recipes.length}`}>
              {recipes.length ? recipes.map(([id, versions]) => (
                <Row key={id} name={id} value={`versions ${[versions].flat().join(' · ') || '—'}`} purpose={<>A <code className="font-mono">changeover</code> command names one of these.</>} />
              )) : <li className="py-1.5 text-xs text-text-tertiary">A changeover command names a recipe declared here.</li>}
            </Group>

            {faults.length > 0 && (
              <Group title={`Fault codes · ${faults.length}`}>
                {faults.map(([code, text]) => <Row key={code} name={code} value={text} purpose="What the code means when the machine reports it." />)}
              </Group>
            )}

            <Group title={`Attributes · ${attributes.length}`}>
              {attributes.length ? attributes.map(([k, v]) => (
                <Row key={k} name={k} value={scalar(v)} purpose="Recorded by the host; searchable from Machines." />
              )) : <li className="py-1.5 text-xs text-text-tertiary">Add attributes from Edit machine: a model, a bay, a nozzle. Machines search finds them.</li>}
            </Group>
          </div>
        </Band>

        <div className="@wall:sticky @wall:top-4 min-w-0">
          <JsonViewer data={machine.definition} label="As declared" />
        </div>
      </div>
    </section>
  );
}
