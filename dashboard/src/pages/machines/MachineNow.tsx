import { useState, type ReactNode } from 'react';
import { Braces, PanelRightOpen } from 'lucide-react';
import type { MachineIndexRow } from '../../api/machine-index';
import type { LineSummaryMachine } from '../../api/machines';
import type { LTEscalationRecord } from '../../api/types';
import { JsonViewer } from '../../components/common/data/JsonViewer';
import { DateValue } from '../../components/common/display/DateValue';
import { Band } from '../../components/common/layout/Band';
import { SectionLabel } from '../../components/common/layout/SectionLabel';
import { CommandForm, type CommandExample } from '../lines/CommandForm';
import { MACHINE_ROW_TYPE, splitByActor } from './history-kinds';
import { RecordList } from './MachineHistory';
import { MACHINE_STATE_FACET, twinAwaiting } from './MachineStrip';
import { endingOf, keptOf, trackedOf, type Clause } from './watch-story';
import { watchSpecOf, watchValuesOf } from './watch-row';

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const ICON_LINK = 'inline-flex items-center gap-1 text-2xs icon-link';

function ClauseRows({ clauses }: { clauses: Clause[] }) {
  return (
    <ul className="divide-y divide-surface-border/50">
      {clauses.map((c, i) => (
        <li key={`${c.code}-${i}`} className="py-2 grid grid-cols-1 @dict-inline:grid-cols-[minmax(0,1fr)_auto] gap-x-4 items-baseline">
          <span className="text-xs text-text-primary first-letter:uppercase">{c.text}</span>
          <code className="text-2xs font-mono text-text-tertiary">{c.code}</code>
          {c.clauses && (
            <div className="col-span-full pl-4 mt-1">
              <ClauseRows clauses={c.clauses} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <SectionLabel className="mb-2">{label}</SectionLabel>
      {children}
    </div>
  );
}

/** The twin's open watch, told as what the machine is doing and what ends it. */
function WatchStory({ watch, machine, onOpen }: { watch: LTEscalationRecord; machine: MachineIndexRow; onOpen: (r: LTEscalationRecord) => void }) {
  const [raw, setRaw] = useState(false);
  const md = (watch.metadata ?? {}) as Record<string, unknown>;
  const spec = watchSpecOf(watch);
  const state = watch.subtype ?? 'watching';
  const ending = endingOf(spec.until);
  const kept = keptOf(spec.take);
  const tracked = trackedOf(spec.aggregate);
  const values = watchValuesOf(watch) ?? {};
  const untracked = Object.keys(values).filter((k) => !tracked.some((t) => t.name === k));
  const items = typeof md.accumulate_count === 'number' ? md.accumulate_count : null;
  const plate = text(md.plateId);
  const serial = text(md.serialNumber);
  return (
    <Band
      title="The twin is watching"
      aside={(
        <span className="flex items-center gap-3">
          <button type="button" onClick={() => setRaw((v) => !v)} aria-pressed={raw} className={ICON_LINK}>
            <Braces className="w-3.5 h-3.5" strokeWidth={1.5} />
            {raw ? 'Hide JSON' : 'Watch JSON'}
          </button>
          <button type="button" onClick={() => onOpen(watch)} className={ICON_LINK}>
            <PanelRightOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
            Details
          </button>
        </span>
      )}
    >
      <div className="space-y-6">
        <div>
          <p className="text-base text-text-primary">
            <span className="font-mono">{machine.machineId}</span> is <span className="font-mono text-accent">{state}</span>
            {plate && <> on plate <span className="font-mono">{plate}</span></>}.
          </p>
          <p className="text-2xs text-text-tertiary mt-1">
            Watch opened <DateValue date={watch.created_at} format="relative" className="!text-inherit" />
            {watch.workflow_id && <> by <span className="font-mono">{watch.workflow_id}</span></>}
            {serial && <> · serial <span className="font-mono">{serial}</span></>}
          </p>
        </div>

        {ending && (
          <Part label={`Stays ${state} until ${ending.mode === 'any' ? 'any' : 'all'} of these`}>
            <ClauseRows clauses={ending.clauses} />
          </Part>
        )}

        {(kept.length > 0 || tracked.length > 0 || untracked.length > 0) && (
          <Part label="Keeps while it waits">
            <ul className="space-y-1.5 text-xs">
              {kept.map((k) => (
                <li key={k.name}>
                  <span className="text-text-primary">Each {k.name} event{k.step ? `, every ${k.step}%` : ''}</span>
                  <span className="text-text-tertiary"> as </span><code className="text-2xs font-mono text-text-secondary">{k.key}</code>
                  {k.keep.length > 0 && <span className="text-text-tertiary"> with {k.keep.join(', ')}</span>}
                </li>
              ))}
              {tracked.map((t) => (
                <li key={t.name}>
                  <code className="text-2xs font-mono text-text-secondary">{t.name}</code>
                  <span className="text-text-tertiary">: {t.reduce} of {t.from}</span>
                  {values[t.name] !== undefined && <span className="text-text-primary">, now {String(values[t.name])}</span>}
                </li>
              ))}
              {untracked.map((k) => (
                <li key={k}>
                  <code className="text-2xs font-mono text-text-secondary">{k}</code>
                  <span className="text-text-primary">, now {String(values[k])}</span>
                </li>
              ))}
            </ul>
          </Part>
        )}

        {items !== null && (
          <p className="text-2xs text-text-tertiary">
            {items} item{items === 1 ? '' : 's'} kept so far. Details lists them.
          </p>
        )}

        {raw && <JsonViewer data={spec} label="watch" />}
      </div>
    </Band>
  );
}

/** The twin has no watch open: it waits on an escalation it parked for a person. */
function TwinAwaiting({ record, machine, onOpen }: { record: LTEscalationRecord; machine: MachineIndexRow; onOpen: (r: LTEscalationRecord) => void }) {
  const state = String(record.metadata?.[MACHINE_STATE_FACET] ?? '');
  return (
    <Band
      title="The twin is waiting on a person"
      aside={(
        <button type="button" onClick={() => onOpen(record)} className={ICON_LINK}>
          <PanelRightOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
          Details
        </button>
      )}
    >
      <div className="space-y-3">
        <p className="text-base text-text-primary">
          <span className="font-mono">{machine.machineId}</span> is <span className="font-mono text-accent">{state}</span> until{' '}
          <code className="font-mono">{record.role}</code> resolves <code className="font-mono">{record.type}</code>.
        </p>
        <p className="text-xs text-text-primary">{record.description}</p>
        <p className="text-2xs text-text-tertiary">
          Parked <DateValue date={record.created_at} format="relative" className="!text-inherit" />
          {record.workflow_id && <> by <span className="font-mono">{record.workflow_id}</span></>}. The twin opens its next watch once it is resolved.
        </p>
      </div>
    </Band>
  );
}

/** Example args for an op: what its schema declares, else the machine's own job and recipe. */
function exampleArgs(op: string, machine: MachineIndexRow, schema?: Record<string, unknown>): Record<string, unknown> {
  if (schema && typeof schema.properties === 'object' && schema.properties) {
    return Object.fromEntries(Object.entries(schema.properties as Record<string, Record<string, unknown>>).map(([k, p]) => {
      const sample = Array.isArray(p.examples) ? p.examples[0] : p.default;
      return [k, sample ?? (p.type === 'number' || p.type === 'integer' ? 0 : p.type === 'boolean' ? false : '')];
    }));
  }
  if (op === 'cancel') return { jobId: machine.job ?? '' };
  if (op === 'changeover') {
    const recipes = (machine.definition as Record<string, unknown>).recipes as Record<string, string[]> | undefined;
    const [id, versions] = Object.entries(recipes ?? {})[0] ?? ['', []];
    return { recipe: { id, version: [versions].flat().pop() ?? '' } };
  }
  return {};
}

/** The command console: act on the machine by hand, with the same request shown over HTTP. */
export function CommandSection({ machine, summary, siteId, fleetId }: { machine: MachineIndexRow; summary: LineSummaryMachine; siteId: string; fleetId: string }) {
  const examples: CommandExample[] = (summary.commandOps ?? []).map((op) => ({ op, args: exampleArgs(op, machine, summary.opArgs?.[op]) }));
  const path = `/api/machines/lines/${encodeURIComponent(siteId)}/${encodeURIComponent(fleetId)}/machines/${encodeURIComponent(machine.machineId)}/commands`;
  return (
    <section aria-label="Command" className="animate-page-enter">
      <Band title="Send a command">
        <div className="space-y-2 mb-6">
          <p className="text-sm text-text-primary">
            Act on <span className="font-mono">{machine.machineId}</span> by hand, as the engineer or technician at the machine.
          </p>
          <p className="text-xs text-text-secondary">
            Each command is signed with your name and kept in History. It parks a <code className="font-mono">machine-command</code> escalation on{' '}
            <code className="font-mono">{machine.role}</code>; the fleet&apos;s gateway sends it to the machine and resolves the escalation with the machine&apos;s reply.
          </p>
        </div>
        <CommandForm siteId={siteId} lineId={fleetId} machine={summary} examples={examples} requestPath={path} />
      </Band>
    </section>
  );
}

/** What the machine is doing now: its twin's watch beside what else is open on it. */
export function NowSection({ open, machine, onOpen }: {
  open: LTEscalationRecord[];
  machine: MachineIndexRow;
  onOpen: (record: LTEscalationRecord) => void;
}) {
  const watch = open.find((r) => r.type === MACHINE_ROW_TYPE.WATCH) ?? null;
  const awaiting = watch ? null : twinAwaiting(open);
  const { people, machine: kept } = splitByActor(open.filter((r) => r !== watch && r !== awaiting));
  const [showKept, setShowKept] = useState(false);
  return (
    <section aria-label={`Now · ${open.length}`} className="@container animate-page-enter">
      <div className="grid grid-cols-1 @wall:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-x-10 gap-y-8 items-start">
        <div className="min-w-0">
          {watch ? <WatchStory watch={watch} machine={machine} onOpen={onOpen} /> : awaiting ? <TwinAwaiting record={awaiting} machine={machine} onOpen={onOpen} /> : (
            <Band title="The twin is watching">
              <p className="text-xs text-text-tertiary">The twin&apos;s watch appears here while a twin watches {machine.machineId}.</p>
            </Band>
          )}
        </div>
        <div className="min-w-0">
          <div className="space-y-6">
            <Band title={`Also open on ${machine.machineId} · ${people.length}`}>
              {people.length ? <RecordList records={people} onOpen={onOpen} label="Open escalations" /> : (
                <p className="text-xs text-text-tertiary">Holds, alarms and rows waiting on a person about {machine.machineId} appear here while they are open.</p>
              )}
            </Band>
            {kept.length > 0 && (
              <Band
                title={`Machine bookkeeping · ${kept.length}`}
                aside={(
                  <button type="button" className="text-xs text-accent hover:underline" aria-expanded={showKept} onClick={() => setShowKept((v) => !v)}>
                    {showKept ? 'Hide' : 'Show'}
                  </button>
                )}
              >
                {showKept
                  ? <RecordList records={kept} onOpen={onOpen} label="Machine bookkeeping" />
                  : <p className="text-xs text-text-tertiary">The gateway&apos;s readies, jobs and commands for {machine.machineId}; it opens and settles them itself.</p>}
              </Band>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
