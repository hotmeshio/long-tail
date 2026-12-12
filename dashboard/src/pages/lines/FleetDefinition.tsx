import type { LineIndexRow, LineSummaryMachine } from '../../api/machines';
import { Band, Fact, Facts } from '../../components/common/layout/Band';

interface FleetRoles { exit?: string; operator?: string; quality?: string; receivers?: string[] }

/** The commands the fleet's machines take, once each, as their codec declares them. */
export function fleetCommands(machines: LineSummaryMachine[]): string[] {
  return [...new Set(machines.flatMap((m) => m.commandOps ?? []))].sort();
}

/**
 * The fleet's definition, read for a person: the
 * people its machines hand to, how its machines are addressed, and the
 * commands they take. Edit fleet changes it.
 */
export function FleetDefinition({ row, machines }: { row: LineIndexRow | undefined; machines: LineSummaryMachine[] }) {
  const definition = (row?.definition ?? {}) as { roles?: FleetRoles; addressing?: string };
  const roles = definition.roles ?? {};
  const commands = fleetCommands(machines);
  return (
    <Band title="Definition">
      <Facts>
        <Fact label="Addressing">{definition.addressing ?? 'declared'}</Fact>
        <Fact label="Operator">{roles.operator ?? 'line-operator'}</Fact>
        <Fact label="Exit">{roles.exit ?? 'line-exit'}</Fact>
        {roles.quality && <Fact label="Quality">{roles.quality}</Fact>}
        {(roles.receivers?.length ?? 0) > 0 && <Fact label="Receivers">{roles.receivers!.join(', ')}</Fact>}
        {commands.length > 0 && <Fact label="Commands">{commands.join(', ')}</Fact>}
      </Facts>
    </Band>
  );
}
