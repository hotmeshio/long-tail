/**
 * watchMachine: one step that listens to a machine. It parks a
 * machine-watch row on the machine's role and sleeps; the gateway adds the
 * events the watch takes, keeps its aggregates, and resolves the row when
 * its `until` holds. The workflow reads what held, the aggregates and the
 * items as data.
 */

import { conditionalAccumulator } from '../../../../services/orchestrator/condition';
import type { CommandTarget } from '../../../../services/machines/commands';
import { machineWatch, type WatchItem, type WatchResolution, type WatchSpec } from '../../../../services/machines/watch';
import type { LTEnvelope } from '../../../../types';

export const WATCH_MACHINE_WORKFLOW = 'watchMachine';

export interface WatchMachineInput extends CommandTarget {
  /** Names this watch; part of the signal key. */
  requestKey: string;
  spec: WatchSpec;
  /** How long to wait if the gateway never resolves it. */
  timeout?: string;
}

export const watchSignalKey = (requestKey: string) => `machine-watch-${requestKey}`;

export async function watchMachine(envelope: LTEnvelope): Promise<any> {
  const input = envelope.data as WatchMachineInput;
  const seen = await conditionalAccumulator<WatchItem, WatchResolution>(watchSignalKey(input.requestKey), {
    ...machineWatch(input, input.spec),
    workflowType: WATCH_MACHINE_WORKFLOW,
    accumulate: {},
    timeout: input.timeout ?? '1h',
  });
  if (!seen) return { type: 'return' as const, data: { machineId: input.machineId, cancelled: true } };
  return {
    type: 'return' as const,
    data: {
      machineId: input.machineId, trigger: seen.$trigger, matched: seen.matched ?? null, aggregate: seen.aggregate ?? {},
      items: seen.$accumulated.map((item) => item.itemKey),
    },
  };
}
