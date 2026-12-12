import { createClient } from '../sdk';
import { startBrokers } from '../services/broker';
import type { LTBrokerConfig } from '../types/broker';
import type { LTStartConfig } from '../types/startup';

/** A container whose every worker is read-only observes; it runs no broker. */
function isReadonlyContainer(config: LTStartConfig): boolean {
  const workers = config.workers ?? [];
  return workers.length > 0 && workers.every((w) => w.connection?.readonly);
}

/** Start the declared brokers and every fleet's governors. */
export async function startDeclaredBrokers(config: LTStartConfig, governors: LTBrokerConfig[] = []): Promise<void> {
  await startBrokers({
    brokers: [...(config.brokers ?? []), ...governors],
    readonly: isReadonlyContainer(config),
    clientFor: (botId) => createClient({ auth: { userId: botId } }),
  });
}
