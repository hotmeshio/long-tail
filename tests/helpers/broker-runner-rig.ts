import { resolveBrokers } from '../../services/broker/config';
import { BrokerRunner, type RunnerDeps } from '../../services/broker/runner';
import type { BrokerSnapshot } from '../../services/broker/status';
import type { BrokerContext, BrokerPass, LTBrokerConfig } from '../../types/broker';

export interface RunnerRig {
  runner: BrokerRunner;
  wakes: string[];
  reports: Array<BrokerSnapshot & { now: boolean }>;
  stuck: string[];
  deposed: string[];
  /** Every value the position store was asked to save. */
  saves: unknown[];
  emit: () => void;
  subscribed: () => number;
}

export interface RigPosition {
  value?: unknown;
  /** Whether a save lands; true by default. */
  save?: (value: unknown) => Promise<boolean>;
}

const live: BrokerRunner[] = [];

/** Stop every runner a rig started; call from afterEach. */
export async function stopRigRunners(): Promise<void> {
  for (const runner of live.splice(0)) await runner.stop();
}

/** A runner over fake deps: in-memory events, reports and position store. */
export function runnerRig(
  run: (ctx: BrokerContext) => Promise<BrokerPass | void>,
  config: Partial<LTBrokerConfig> = {},
  position: RigPosition | null = {},
): RunnerRig {
  const wakes: string[] = [];
  const [broker] = resolveBrokers([{
    name: 'print', roles: ['need'], every: '10s', minGap: '20ms', timeout: '60ms', backoff: { min: '10ms', max: '40ms' }, ...config,
    run: async (ctx) => {
      wakes.push(ctx.wokenBy);
      return run(ctx);
    },
  }]);
  const reports: RunnerRig['reports'] = [];
  const stuck: string[] = [];
  const deposed: string[] = [];
  const saves: unknown[] = [];
  const listeners = new Set<() => void>();
  const deps: RunnerDeps = {
    lt: {} as RunnerDeps['lt'],
    subscribe: (_roles, onEvent) => {
      listeners.add(onEvent);
      return () => listeners.delete(onEvent);
    },
    report: (_name, snapshot, opts) => reports.push({ ...snapshot, now: opts?.now === true }),
    onStuck: (name) => stuck.push(name),
    onDeposed: (name) => deposed.push(name),
    position: position
      ? {
          value: position.value ?? null,
          save: async (value) => {
            saves.push(value);
            return position.save ? position.save(value) : true;
          },
        }
      : undefined,
  };
  const runner = new BrokerRunner(broker, deps);
  live.push(runner);
  return {
    runner, wakes, reports, stuck, deposed, saves,
    emit: () => listeners.forEach((l) => l()),
    subscribed: () => listeners.size,
  };
}
