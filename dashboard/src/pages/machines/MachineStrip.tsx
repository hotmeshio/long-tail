import type { MachineIndexRow } from '../../api/machine-index';
import type { LTEscalationRecord } from '../../api/types';
import { DateValue } from '../../components/common/display/DateValue';
import { FigureTile } from '../../components/common/display/FigureTile';
import { MACHINE_ROW_TYPE } from './history-kinds';
import { attributesLine, conditionOf } from './machine-display';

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

const SERVICE = { IN: 'in service', OUT: 'out of service' } as const;

/** Always-visible figures: state, work in hand, commands, condition, and service. */
export function MachineStrip({ machine, open }: { machine: MachineIndexRow; open: LTEscalationRecord[] }) {
  const watch = openWatch(open);
  const awaiting = watch ? null : twinAwaiting(open);
  const plate = typeof watch?.metadata?.plateId === 'string' ? watch.metadata.plateId : null;
  const condition = conditionOf(machine);
  const { health } = machine;
  const attributes = attributesLine(machine.attributes);
  const state = machine.state ?? 'no twin';
  const holding = plate ?? machine.job ?? '—';
  const inHand = machine.job ? `Order ${machine.job}` : 'Nothing in hand';
  const queued = health.waiting ? `${plural(health.waiting, 'job')} queued` : 'Queue clear';
  const replies = health.commands ? 'Waiting on a reply' : 'None open';
  const watches = plural(health.watches, 'watch', 'watches');
  const standing = health.heldFor ? `Held: ${health.heldFor}` : condition || 'Online';
  const people = health.people ? `${plural(health.people, 'escalation')} for a person` : 'Nothing for a person';
  const address = machine.address ?? machine.machineId;
  return (
    <section aria-label="Machine overview" className="@container">
      {/* Always one row of five: the treatment shrinks with the container, the row never wraps. */}
      <div className="grid grid-cols-5 gap-1 @grp-cols:gap-1.5 @dict-pairs:gap-2 @wall:gap-3">
        <FigureTile
          accent
          label="State"
          short="State"
          tiny="State"
          value={state}
          title={`State: ${state}${awaiting ? `, waiting on ${awaiting.role}` : ''}. Holding ${holding}.`}
          lines={[
            watch ? <>Since <DateValue date={watch.created_at} format="relative" className="!text-inherit" /></>
              : awaiting ? `Waiting on ${awaiting.role}` : 'No open watch',
            holding,
          ]}
        />
        <FigureTile
          label="Jobs · waiting"
          short="Jobs"
          tiny="Jobs"
          value={`${health.working} · ${health.waiting}`}
          title={`Jobs: ${inHand}. ${queued}.`}
          lines={[inHand, queued]}
        />
        <FigureTile
          label="Commands"
          short="Commands"
          tiny="Cmds"
          value={health.commands}
          title={`Commands: ${replies}. ${watches}.`}
          lines={[replies, watches]}
        />
        <FigureTile
          warning={health.attention}
          label="Condition"
          short="Condition"
          tiny="Cond"
          value={health.holds ? 'held' : condition ? (health.attention ? 'attention' : 'noted') : 'ok'}
          title={`Condition: ${standing}. ${people}.`}
          lines={[standing, people]}
        />
        <FigureTile
          label="Service"
          short="Service"
          tiny="Svc"
          value={machine.enabled ? SERVICE.IN : SERVICE.OUT}
          compactValue={machine.enabled ? 'in' : 'out'}
          title={`Service: ${machine.enabled ? SERVICE.IN : SERVICE.OUT}. ${address}. ${attributes || 'No attributes'}.`}
          lines={[address, attributes || 'No attributes']}
        />
      </div>
    </section>
  );
}
