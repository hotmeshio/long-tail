import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type AddressInfo, type Server } from 'net';

import { MqttSession } from '../../../lib/machines/transport/mqtt-session';

/** CONNACK, session not present, connection accepted. */
const CONNACK = Buffer.from([0x20, 0x02, 0x00, 0x00]);

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

const listen = (server: Server) => new Promise<number>((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
});

/** A broker that accepts any CONNECT and nothing more. */
async function acceptingBroker(): Promise<number> {
  const server = createServer((socket) => {
    socket.once('data', () => socket.write(CONNACK));
    socket.on('error', () => undefined);
    server.once('close', () => socket.destroy());
  });
  servers.push(server);
  return listen(server);
}

/** A broker that accepts CONNECT, then acknowledges nothing and never hangs up: one gone silent mid-session. */
async function silentBroker(): Promise<{ port: number; connections: () => number }> {
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.once('data', () => socket.write(CONNACK));
    socket.on('error', () => undefined);
    server.once('close', () => socket.destroy());
  });
  servers.push(server);
  return { port: await listen(server), connections: () => connections };
}

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await new Promise((r) => server.close(r));
  return port;
}

describe('MqttSession.open', () => {
  it('connects to the next broker in a list when the first refuses', async () => {
    const [dead, live] = [await closedPort(), await acceptingBroker()];
    const session = await MqttSession.open({ url: `mqtt://127.0.0.1:${dead},mqtt://127.0.0.1:${live}`, protocolVersion: 4, clean: true }, 'failover');
    expect(session.connected).toBe(true);
    await session.close(false);
  });

  it('rejects once every broker in a list has refused, naming the list and the last error', async () => {
    const url = `mqtt://127.0.0.1:${await closedPort()},mqtt://127.0.0.1:${await closedPort()}`;
    await expect(MqttSession.open({ url, protocolVersion: 4, clean: true }, 'nobody')).rejects.toThrow(new RegExp(`MQTT nobody could not connect to ${url}: .*ECONNREFUSED`));
  });

  it('rejects a single broker on its first refusal', async () => {
    const url = `mqtt://127.0.0.1:${await closedPort()}`;
    await expect(MqttSession.open({ url, protocolVersion: 4, clean: true }, 'alone')).rejects.toThrow(/MQTT alone could not connect to .*ECONNREFUSED/);
  });
});

describe('MqttSession.close', () => {
  it('drops the socket after the grace when the broker never acknowledges, and never reconnects', async () => {
    const broker = await silentBroker();
    const session = await MqttSession.open({ url: `mqtt://127.0.0.1:${broker.port}`, protocolVersion: 4, clean: true }, 'silent');
    void session.publish('t', 'never acknowledged', 1).catch(() => undefined);
    const started = performance.now();
    await session.close(true, 100);
    expect(performance.now() - started).toBeLessThan(1_000);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(broker.connections()).toBe(1);
  });
});
