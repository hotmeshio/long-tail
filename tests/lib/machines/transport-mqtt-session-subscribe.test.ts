import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type AddressInfo, type Server, type Socket } from 'net';

import { MqttSession } from '../../../lib/machines/transport/mqtt-session';
import { until } from '../../../services/machines/testing/wait';

const CONNACK = Buffer.from([0x20, 0x02, 0x00, 0x00]);
const PINGRESP = Buffer.from([0xd0, 0x00]);
const GRANTED = 0x01;
const REFUSED = 0x80;

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

/** Each packet in a chunk: its type byte and body. */
function* packets(chunk: Buffer): Generator<{ type: number; body: Buffer }> {
  let at = 0;
  while (at < chunk.length) {
    const type = chunk[at++];
    let length = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = chunk[at++];
      length += (byte & 0x7f) << shift;
      if (!(byte & 0x80)) break;
    }
    yield { type, body: chunk.subarray(at, at + length) };
    at += length;
  }
}

/** The filters of a SUBSCRIBE body, after its packet id. */
function filtersOf(body: Buffer): string[] {
  const filters: string[] = [];
  for (let at = 2; at < body.length;) {
    const length = body.readUInt16BE(at);
    filters.push(body.subarray(at + 2, at + 2 + length).toString());
    at += 2 + length + 1;
  }
  return filters;
}

/** A broker that answers each subscription as `grant` says, and records every one asked for. */
async function broker(grant: (filter: string, asked: number) => number) {
  const asked: { filter: string; code: number }[] = [];
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      for (const { type, body } of packets(chunk)) {
        if (type >> 4 === 1) socket.write(CONNACK);
        if (type >> 4 === 12) socket.write(PINGRESP);
        if (type >> 4 !== 8) continue;
        const codes = filtersOf(body).map((filter) => {
          const code = grant(filter, asked.filter((a) => a.filter === filter).length);
          asked.push({ filter, code });
          return code;
        });
        socket.write(Buffer.from([0x90, 2 + codes.length, body[0], body[1], ...codes]));
      }
    });
  });
  servers.push(server);
  server.on('close', () => sockets.forEach((s) => s.destroy()));
  const port = await new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
  /** Drop every connection, as a broker node that goes away does. */
  const drop = () => sockets.splice(0).forEach((s) => s.destroy());
  return { port, asked, drop };
}

describe('MqttSession subscriptions', () => {
  it('throws when the broker refuses a subscription, naming the filter, so the caller can try again', async () => {
    const b = await broker(() => REFUSED);
    const session = await MqttSession.open({ url: `mqtt://127.0.0.1:${b.port}`, protocolVersion: 4, clean: true }, 'refused');
    try {
      await expect(session.subscribe('device/a/request', () => undefined)).rejects.toThrow('MQTT refused could not subscribe to device/a/request');
    } finally {
      await session.close(false);
    }
  });

  it('after a reconnect, asks again for a subscription the broker refused until it is granted', async () => {
    // Granted at first, refused once after the reconnect while the cluster recovers, then granted.
    const b = await broker((_filter, asked) => (asked === 1 ? REFUSED : GRANTED));
    const session = await MqttSession.open({ url: `mqtt://127.0.0.1:${b.port}`, protocolVersion: 4, clean: true }, 'resubscribes');
    try {
      await session.subscribe('device/a/request', () => undefined);
      b.drop();
      await until(() => b.asked.length === 3, 8_000);
      expect(b.asked).toEqual([
        { filter: 'device/a/request', code: GRANTED },
        { filter: 'device/a/request', code: REFUSED },
        { filter: 'device/a/request', code: GRANTED },
      ]);
    } finally {
      await session.close(false);
    }
  }, 10_000);
});
