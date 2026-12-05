/**
 * The mock fleet as a process: one MQTT session per machine, each logged in
 * with its own credentials, plus the drill and payload HTTP server. With
 * MACHINE_FLEET_ADDRESSES each machine speaks as its own permanent address.
 *
 *   MACHINE_TRANSPORT=nats|mqtt MACHINE_MQTT_URL=mqtts://site-nats:8883 \
 *   MACHINE_MQTT_CERT=/certs/{clientId}.pem ... npx ts-node examples/workflows/machine-line/mock/main.ts
 */

import { loadMachineLineConfig } from '../../../../services/machines/config';
import { readFleet, readAddresses, withAddresses } from '../fleet';
import { createLinkFactory } from '../../../../services/machines/select';
import { startDrillServer } from './drills';
import { MockFleet } from './mock-fleet';
import { mockSettingsFromEnv } from './settings';

async function main(): Promise<void> {
  // 1. Config, fleet and links
  const config = loadMachineLineConfig({ ...process.env, MACHINE_ESCALATION_FEED: 'memory' });
  const fleet = withAddresses(readFleet(config.lineConfigPath), readAddresses(process.env.MACHINE_FLEET_ADDRESSES));
  const settings = mockSettingsFromEnv();
  const port = Number(process.env.MOCK_LINE_PORT ?? 8090);
  const publicUrl = process.env.MOCK_LINE_PUBLIC_URL ?? `http://localhost:${port}`;
  const mock = new MockFleet(fleet, settings, createLinkFactory(config), publicUrl);

  // 2. Machines online, then the drill server
  await mock.start();
  const server = await startDrillServer(mock, port);
  console.log(JSON.stringify({ level: 'info', event: 'mock_fleet.started', site: fleet.siteId, fleet: fleet.lineId, port, broker: config.mqtt?.url }));

  // 3. Graceful stop drops each will
  const stop = async () => {
    server.close();
    await mock.stop();
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

main().catch((err) => {
  console.error(JSON.stringify({ level: 'error', event: 'mock_line.failed', error: err.message }));
  process.exit(1);
});
