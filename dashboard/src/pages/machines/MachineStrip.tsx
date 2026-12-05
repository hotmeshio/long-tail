import type { ReactNode } from 'react';
import type { MachineIndexRow } from '../../api/machine-index';
import type { LTEscalationRecord } from '../../api/types';
import { DateValue } from '../../components/common/display/DateValue';
import { MACHINE_ROW_TYPE } from './history-kinds';
import { attributesLine, conditionOf } from './machine-display';

/** One figure: a label, a value, and up to two short lines. */
function Tile({ label, value, lines, accent = false, warning = false }: {
  label: string;
  value: ReactNode;
  lines: ReactNode[];
  accent?: boolean;
  warning?: boolean;
}) {
  const frame = accent
    ? 'bg-accent text-text-inverse'
    : warning ? 'border border-status-warning/70 text-text-primary' : 'border border-surface-border text-text-primary';
  const quiet = accent ? 'text-text-inverse/80' : 'text-text-secondary';
  return (
    <div className={`min-w-0 rounded-md px-2 py-1.5 @dict-pairs:px-3 @dict-pairs:py-2 @wall:px-4 @wall:py-3 space-y-0.5 @dict-pairs:space-y-1 ${frame}`}>
      <p className={`text-2xs font-semibold uppercase tracking-widest truncate ${accent ? 'text-text-inverse/80' : 'text-text-tertiary'}`}>{label}</p>
      <p className={`text-sm @table:text-base @wall:text-2xl font-light tabular-nums truncate ${warning ? 'text-status-warning' : ''}`}>{value}</p>
      {lines.map((line, i) => (
        <p key={i} className={`hidden @dict-pairs:block text-xs tabular-nums truncate ${quiet}`}>{line}</p>
      ))}
    </div>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The twin's open watch: the newest pending machine-watch. */
export function openWatch(open: LTEscalationRecord[]): LTEscalationRecord | null {
  return open.find((r) => r.type === MACHINE_ROW_TYPE.WATCH) ?? null;
}

/** The facet a twin sets on an escalation it parks for a person, naming the machine's state meanwhile. */
export const MACHINE_STATE_FACET = 'machineState';

/** What the twin waits on when it has no watch open: the newest escalation it parked for a person. */
export function twinAwaiting(open: LTEscalationRecord[]): LTEscalationRecord | null {
  return open.find((r) => typeof r.metadata?.[MACHINE_STATE_FACET] === 'string') ?? null;
}

/** Always-visible figures: state, work in hand, commands, condition, and service. */
export function MachineStrip({ machine, open }: { machine: MachineIndexRow; open: LTEscalationRecord[] }) {
  const watch = openWatch(open);
  const awaiting = watch ? null : twinAwaiting(open);
  const plate = typeof watch?.metadata?.plateId === 'string' ? watch.metadata.plateId : null;
  const condition = conditionOf(machine);
  const { health } = machine;
  const attributes = attributesLine(machine.attributes);
  return (
    <section aria-label="Machine overview" className="@container">
      <div className="grid grid-cols-2 @form-cols:grid-cols-3 @table:grid-cols-5 gap-1.5 @dict-pairs:gap-2 @wall:gap-3">
        <Tile
          accent
          label="State"
          value={machine.state ?? 'no twin'}
          lines={[
            watch ? <>Since <DateValue date={watch.created_at} format="relative" className="!text-inherit" /></>
              : awaiting ? `Waiting on ${awaiting.role}` : 'No open watch',
            plate ?? machine.job ?? '—',
          ]}
        />
        <Tile
          label="Jobs · waiting"
          value={`${health.working} · ${health.waiting}`}
          lines={[machine.job ? `Order ${machine.job}` : 'Nothing in hand', health.waiting ? `${plural(health.waiting, 'job')} queued` : 'Queue clear']}
        />
        <Tile label="Commands" value={health.commands} lines={[health.commands ? 'Waiting on a reply' : 'None open', plural(health.watches, 'watch', 'watches')]} />
        <Tile
          warning={health.attention}
          label="Condition"
          value={health.holds ? 'held' : condition ? (health.attention ? 'attention' : 'noted') : 'ok'}
          lines={[
            health.heldFor ? `Held: ${health.heldFor}` : condition || 'Online',
            health.people ? plural(health.people, 'escalation') + ' for a person' : 'Nothing for a person',
          ]}
        />
        <Tile
          label="Service"
          value={machine.enabled ? 'in service' : 'out of service'}
          lines={[machine.address ?? machine.machineId, attributes || 'No attributes']}
        />
      </div>
    </section>
  );
}
