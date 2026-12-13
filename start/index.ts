import { Durable } from '@hotmeshio/hotmesh';

import { loggerRegistry } from '../lib/logger';
import { telemetryRegistry } from '../lib/telemetry';
import { eventRegistry } from '../lib/events';
import { MESSAGING_LOG, messagingRegistry } from '../lib/messaging';
import { CallbackEventAdapter } from '../lib/events/callback';
import { MachineSurface } from '../services/machines/surface';
import { registerMachineSurface } from '../modules/machines';
import { withMachineRoles } from '../services/machines/roles';
import { syncDeclaredLines, watchLineRegistry } from '../services/machines/registry-sync';
import { resolveFleets } from '../lib/machines/fleet';
import { registerFleetProvisions } from '../services/machines/fleet-provision';
import { stopBrokers } from '../services/broker';
import { startDeclaredBrokers } from './brokers';
import { maintenanceRegistry } from '../services/maintenance';
import { cronRegistry } from '../services/cron';
import { disconnectRetention } from '../services/retention';
import { mcpRegistry } from '../services/mcp';
import { escalationStrategyRegistry } from '../services/escalation-strategy';

import { applyDatabaseConfig, applyServerAuthConfig } from './config';
import { registerAdapters } from './adapters';
import { durableProviderRegistry, startDurableRelay, stopDurableRelay } from '../services/durable-provider';
import { buildConnection, collectWorkers, startWorkers } from './workers';
import { startServer } from './server';
import { LTExpressAdapter } from '../adapters/express';
import { systemEventsConfig } from '../lib/events/system-events';

import type { LTStartConfig, LTInstance } from '../types/startup';

/**
 * Start Long Tail with a declarative configuration.
 *
 * Handles database connection, migrations, adapter registration,
 * worker startup, and the embedded API server. Returns a client
 * for starting workflows and a shutdown function.
 *
 * @example Standard worker
 * ```typescript
 * import { start } from '@hotmeshio/long-tail';
 * import * as myWorkflow from './workflows/my-workflow';
 *
 * const lt = await start({
 *   database: { host: 'localhost', port: 5432, user: 'postgres', password: 'password', database: 'mydb' },
 *   workers: [
 *     { taskQueue: 'my-queue', workflow: myWorkflow.myWorkflow },
 *   ],
 * });
 * ```
 *
 * @example Dashboard for a remote system
 *
 * Point at another system's Postgres database and register its workflows
 * by name with `readonly` connections. The dashboard discovers and displays
 * them, and invocations are picked up by the real workers in the other system.
 *
 * ```typescript
 * import { start } from '@hotmeshio/long-tail';
 *
 * const lt = await start({
 *   database: { connectionString: 'postgres://shared-db:5432/other-system' },
 *   workers: [
 *     { taskQueue: 'ingest', workflow: 'orderPipeline', connection: { readonly: true } },
 *     { taskQueue: 'ingest', workflow: 'invoiceReconciler', connection: { readonly: true } },
 *     { taskQueue: 'billing', workflow: 'paymentProcessor', connection: { readonly: true } },
 *   ],
 *   server: { port: 4000 },
 * });
 *
 * // Workflows appear in the dashboard UI — invoke, audit, and view executions
 * // without competing for work. The real workers handle execution.
 * ```
 */
export async function start(startConfig: LTStartConfig): Promise<LTInstance> {
  // 1. Apply database config
  applyDatabaseConfig(startConfig.database);

  // 2. Apply server/auth config
  await applyServerAuthConfig(startConfig);

  // 3. Register adapters; messaging connects first, since events and machines use it.
  // An unreachable NATS is logged and Long Tail starts, as events always have; what needs streams fails then.
  registerAdapters(startConfig);
  await messagingRegistry.connect().catch((err) => {
    loggerRegistry.error(`${MESSAGING_LOG.CONNECT_FAILED} ${err instanceof Error ? err.message : String(err)}`);
  });
  loggerRegistry.info('[long-tail] starting...');

  // 4-5. Collect workers, run migrations, start workers, seed data
  const machinesConfig = startConfig.machines ? resolveFleets(startConfig.machines) : null;
  if (machinesConfig && machinesConfig.declareRoles !== false) {
    startConfig = { ...startConfig, roles: withMachineRoles(startConfig.roles, machinesConfig.lines) };
  }
  const { workers, builtinMcpServerFactories } = await collectWorkers(startConfig);
  const { adminUserId } = await startWorkers(startConfig, workers, builtinMcpServerFactories);
  startDurableRelay();

  // 5b. Machines, after the workers exist so their rows publish lifecycle events.
  // Code lines land in the registry under the configSource rules; the surface runs every line the registry holds.
  let machines: MachineSurface | null = null;
  let unwatchLines: (() => void) | null = null;
  if (machinesConfig) {
    const callbacks = eventRegistry.getAdapter(CallbackEventAdapter);
    const { lines } = await syncDeclaredLines(machinesConfig.lines, (startConfig.configSource ?? 'db') === 'code', machinesConfig.resets);
    machines = MachineSurface.start({ ...machinesConfig, lines, callbacks });
    if (callbacks) unwatchLines = watchLineRegistry(machines, callbacks);
  }
  registerMachineSurface(machines);
  registerFleetProvisions(machinesConfig?.provisions ?? {});

  // 5c. Brokers, after roles are seeded; one container across the deployment runs them.
  await startDeclaredBrokers(startConfig, machinesConfig?.governors);

  // 6. Start embedded server (if enabled)
  const serverEnabled = startConfig.server?.enabled !== false;
  let httpServer: ReturnType<typeof startServer> | null = null;
  if (serverEnabled) {
    const adapter = new LTExpressAdapter();
    if (startConfig.server?.securityHeaders) adapter.setSecurityHeaders(startConfig.server.securityHeaders);
    httpServer = startServer(adapter);
    await adapter.attachServer(httpServer);
  }

  // 7. Return instance
  const connection = buildConnection();
  const client = new Durable.Client({ connection, events: systemEventsConfig });

  const shutdown = async () => {
    loggerRegistry.info('[long-tail] shutting down...');
    await stopDurableRelay();
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    }
    await stopBrokers();
    if (machines) {
      unwatchLines?.();
      await machines.stop();
      registerMachineSurface(null);
    }
    if (mcpRegistry.hasAdapter) {
      await mcpRegistry.disconnect();
    }
    if (cronRegistry.hasActiveCrons) {
      await cronRegistry.disconnect();
    }
    if (maintenanceRegistry.hasConfig) {
      await maintenanceRegistry.disconnect();
    }
    await disconnectRetention();
    if (eventRegistry.hasAdapters) {
      await eventRegistry.disconnect();
    }
    await messagingRegistry.disconnect();
    if (telemetryRegistry.hasAdapter) {
      await telemetryRegistry.disconnect();
    }
    escalationStrategyRegistry.clear();
    durableProviderRegistry.clear();
    await Durable.shutdown();
    loggerRegistry.info('[long-tail] shutdown complete');
  };

  return { client, shutdown, adminUserId };
}
