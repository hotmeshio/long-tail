import { createClient } from '../sdk';
import { startBrokers } from '../services/broker';
import type { LTStartConfig } from '../types/startup';

/** A container whose every worker is read-only observes; it runs no broker. */
function isReadonlyContainer(config: LTStartConfig): boolean {
  const workers = config.workers ?? [];
  return workers.length > 0 && workers.every((w) => w.connection?.readonly);
}

export async function startDeclaredBrokers(config: LTStartConfig): Promise<void> {
  await startBrokers({
    brokers: config.brokers,
    readonly: isReadonlyContainer(config),
    clientFor: (botId) => createClient({ auth: { userId: botId } }),
  });
}
