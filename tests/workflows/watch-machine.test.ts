import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client as Postgres } from 'pg';
import { Durable } from '@hotmeshio/hotmesh';

import { postgres_options, sleepFor } from '../setup';
import { connectTelemetry, disconnectTelemetry } from '../setup/telemetry';
import { migrate } from '../../lib/db/migrate';
import * as escalationService from '../../services/escalation';
import * as userService from '../../services/user';
import { eventRegistry } from '../../lib/events';
import { systemEventsConfig } from '../../lib/events/system-events';
import { watchMachine, watchSignalKey } from '../../examples/workflows/machine-line';
import { commandTarget } from '../../services/machines/commands';
import type { WatchSpec } from '../../services/machines/watch';
import { MachineGateway } from '../../services/machines/gateway/gateway';
import { silentLog } from '../../services/machines/gateway/log';
import { ensureFleetAccount } from '../../services/machines/identities';
import { CallbackEventAdapter } from '../../lib/events/callback';
import { DEMO_FLEET } from '../../examples/workflows/machine-line/fleet';
import { LEVEL, lineFilter } from '../../lib/machines/protocol';
import { CallbackEscalationFeed, MemoryMachineBus } from '../../lib/machines/transport';
import { ApiLineEscalations } from '../../services/machines/gateway/api-escalations';
import { ROOT, startHarness, REAL_ORCHESTRATOR_BROKER, type Harness } from '../helpers/machine-line-fixtures';

const { Connection, Client, Worker } = Durable;

async function eventually(check: () => Promise<boolean>, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await sleepFor(100);
  }
}
const TASK_QUEUE = 'test-watch-machine';
const LINE = { ...structuredClone(DEMO_FLEET), lineId: `line-${Date.now().toString(36)}` };

// A workflow parks a watch through the real orchestrator; the gateway hears
// the mock press, adds the items the watch takes, and resolves it as the
// machine when its until holds. The workflow wakes once, with the result.

describe('watch a machine (workflow + gateway + mock line)', () => {
  let client: InstanceType<typeof Client>;
  let line: Harness;
  let gateway: MachineGateway;
  let fleetUserId: string;

  beforeAll(async () => {
    await connectTelemetry();
    await Connection.connect({ class: Postgres, options: postgres_options });
    await migrate();
    fleetUserId = await ensureFleetAccount(LINE);

    line = await startHarness({ msPerSec: 2 }, LINE, REAL_ORCHESTRATOR_BROKER);
    const callbacks = new CallbackEventAdapter();
    eventRegistry.register(callbacks);
    await eventRegistry.connect();
    const feed = new CallbackEscalationFeed(callbacks, 50);

    const connection = { class: Postgres, options: postgres_options };
    const worker = await Worker.create({ connection, taskQueue: TASK_QUEUE, workflow: watchMachine, events: systemEventsConfig });
    await worker.run();
    client = new Client({ connection, events: systemEventsConfig } as any);

    gateway = new MachineGateway({
      bus: new MemoryMachineBus(line.broker, lineFilter(ROOT, LINE.siteId, LINE.lineId)),
      feed, lt: new ApiLineEscalations(fleetUserId), line: LINE, log: silentLog,
      settings: { topicRoot: ROOT, replyTimeoutMs: 2_000, dispatchAttempts: 2, offlineDebounceMs: 60_000, dispatchTtlMs: 600_000, quietMs: 0 },
    });
    await gateway.start();
  }, 60_000);

  afterAll(async () => {
    await gateway?.stop();
    await line?.stop();
    const { getPool } = await import('../../lib/db');
    await getPool().query(`DELETE FROM lt_escalations WHERE metadata->>'lineId' = $1`, [LINE.lineId]);
    for (const id of [fleetUserId]) await userService.deleteUser(id);
    eventRegistry.clear();
    await sleepFor(500);
    await Durable.shutdown();
    await disconnectTelemetry();
  }, 20_000);

  async function start(spec: WatchSpec) {
    const requestKey = `W${Durable.guid().slice(0, 8)}`;
    const handle = await client.workflow.start({
      args: [{ data: { ...commandTarget(LINE, 'press-01'), requestKey, spec } }],
      taskQueue: TASK_QUEUE, workflowName: 'watchMachine', workflowId: `wm-${requestKey}`, expire: 300,
    });
    await eventually(async () => {
      const row = await escalationService.getEscalationBySignalKey(watchSignalKey(requestKey));
      return ((row?.metadata as Record<string, any> | undefined)?.accumulate_keys ?? []).includes('seed') || row?.status === 'resolved';
    }, 15_000);
    return { requestKey, result: async () => ((await handle.result()) as { data: Record<string, any> }).data };
  }

  const press = () => line.line.machine('press-01');
  const report = (body: Record<string, unknown>) => press().publishJob({ jobId: 'WJ1', unitId: 'WU1', orderRef: 'ORD-W', recipe: null, carrierId: null, ...body });

  it('wakes once, on the event it waits for, with its items and aggregates', async () => {
    const watch = await start({
      take: { started: { key: 'started' }, progress: { key: 'pct:{step}', step: 50, keep: ['percent'] } },
      aggregate: { percent: { from: 'progress.percent', reduce: 'latest' } },
      until: { on: 'finished' },
    });
    await report({ event: 'started' });
    for (const percent of [20, 55, 90]) await report({ event: 'progress', percent });
    await report({ event: 'finished', result: 'ok', reason: null, measurements: [], materials: [], startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), durationMs: 1 });
    const data = await watch.result();
    expect(data).toEqual({ machineId: 'press-01', trigger: 'resolve', matched: 'on:finished', aggregate: { percent: 90 }, items: ['seed', 'started', 'pct:50'] });
    const row = await escalationService.getEscalationBySignalKey(watchSignalKey(watch.requestKey));
    expect(row).toMatchObject({ type: 'machine-watch', role: 'line-bond', status: 'resolved' });
    expect(row!.assigned_to).toBeFalsy();
    expect(row!.metadata).not.toHaveProperty('watch');
    expect(row!.metadata).not.toHaveProperty('aggregate');
    expect(JSON.parse(row!.envelope as string).watch).toMatchObject({ until: { on: 'finished' } });
  }, 60_000);

  it('wakes at once on an alarm already raised', async () => {
    const raised = await press().alarms.raise('F-9', LEVEL.CRITICAL, 'feed ran out');
    await sleepFor(300);
    const watch = await start({ until: { any: [{ on: 'finished' }, { is: { alarm: 'raised' } }] } });
    expect(await watch.result()).toMatchObject({ trigger: 'resolve', matched: 'is:alarm=raised', items: ['seed'] });
    await press().alarms.clear(raised.alarmId);
  }, 60_000);

  it('a watch the line cannot serve wakes with the reason', async () => {
    const requestKey = `W${Durable.guid().slice(0, 8)}`;
    const handle = await client.workflow.start({
      args: [{ data: { ...commandTarget(LINE, 'press-01'), requestKey, spec: { take: { progress: { keep: ['nozzle'] } } } } }],
      taskQueue: TASK_QUEUE, workflowName: 'watchMachine', workflowId: `wm-${requestKey}`, expire: 300,
    });
    expect(((await handle.result()) as any).data).toMatchObject({ matched: 'refused', trigger: 'resolve' });
  }, 60_000);
});
