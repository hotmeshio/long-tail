import { useState } from 'react';
import type { MachineIndexRow } from '../../api/machine-index';
import type { LineSummaryMachine } from '../../api/machines';
import type { LTEscalationRecord } from '../../api/types';
import { Band } from '../../components/common/layout/Band';
import { CommandForm, type CommandExample } from '../lines/CommandForm';
import { MACHINE_ROW_TYPE, splitByActor } from './history-kinds';
import { RecordList } from './MachineHistory';
import { twinAwaiting } from './MachineStrip';
import { TwinAwaiting, WatchStory } from './WatchStory';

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

/** The machine now: its current state beside its open escalations. */
export function NowSection({ open, machine, onOpen, onCommand }: {
  open: LTEscalationRecord[];
  machine: MachineIndexRow;
  onOpen: (record: LTEscalationRecord) => void;
  /** Opens the command console, for a caller who may send one. */
  onCommand?: () => void;
}) {
  const watch = open.find((r) => r.type === MACHINE_ROW_TYPE.WATCH) ?? null;
  const awaiting = watch ? null : twinAwaiting(open);
  const { people, machine: kept } = splitByActor(open.filter((r) => r !== watch && r !== awaiting));
  const [showKept, setShowKept] = useState(false);
  return (
    <section aria-label={`Now · ${open.length}`} className="@container animate-page-enter">
      <div className="grid grid-cols-1 @wall:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-x-10 gap-y-8 items-start">
        <div className="min-w-0">
          {watch ? <WatchStory watch={watch} onOpen={onOpen} onCommand={onCommand} /> : awaiting ? <TwinAwaiting record={awaiting} onOpen={onOpen} /> : (
            <Band title="Current state">
              <p className="text-xs text-text-tertiary">Shown while a twin runs for {machine.machineId}.</p>
            </Band>
          )}
        </div>
        <div className="min-w-0">
          <div className="space-y-6">
            <Band title={`Open escalations · ${people.length}`}>
              {people.length ? <RecordList records={people} onOpen={onOpen} label="Open escalations" /> : (
                <p className="text-xs text-text-tertiary">Holds, alarms and other escalations for {machine.machineId} that a person resolves.</p>
              )}
            </Band>
            {kept.length > 0 && (
              <Band
                title={`Gateway activity · ${kept.length}`}
                aside={(
                  <button type="button" className="text-xs text-accent hover:underline" aria-expanded={showKept} onClick={() => setShowKept((v) => !v)}>
                    {showKept ? 'Hide' : 'Show'}
                  </button>
                )}
              >
                {showKept
                  ? <RecordList records={kept} onOpen={onOpen} label="Gateway activity" />
                  : <p className="text-xs text-text-tertiary">Ready signals, jobs and commands for {machine.machineId}, opened and resolved by the gateway.</p>}
              </Band>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
