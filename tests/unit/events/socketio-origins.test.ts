import { describe, it, expect, vi, afterEach } from 'vitest';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';

vi.mock('../../../lib/logger', () => ({
  loggerRegistry: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { SocketIOEventAdapter } from '../../../lib/events/socketio';

const ALLOWED = 'https://lt.example.com';
let server: Server | null = null;
let adapter: SocketIOEventAdapter | null = null;

afterEach(async () => {
  await adapter?.disconnect();
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
  adapter = null;
});

async function start(options?: ConstructorParameters<typeof SocketIOEventAdapter>[0]): Promise<string> {
  server = createServer();
  adapter = new SocketIOEventAdapter(options);
  adapter.attachServer(server);
  await adapter.connect();
  await new Promise<void>((resolve) => server!.listen(0, () => resolve()));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

function handshake(base: string, origin?: string) {
  return fetch(`${base}/socket.io/?EIO=4&transport=polling`, { headers: origin ? { Origin: origin } : {} });
}

describe('SocketIOEventAdapter origins', () => {
  it('admits any origin by default', async () => {
    const base = await start();
    const res = await handshake(base, 'https://elsewhere.example');
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('admits a listed origin and refuses others', async () => {
    const base = await start({ corsOrigins: [ALLOWED] });
    const allowed = await handshake(base, ALLOWED);
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(ALLOWED);
    expect((await handshake(base, 'https://elsewhere.example')).status).toBe(403);
  });

  it('admits a client that sends no Origin header', async () => {
    const base = await start({ corsOrigins: [ALLOWED] });
    expect((await handshake(base)).status).toBe(200);
  });

  it('an empty list keeps the default', async () => {
    const base = await start({ corsOrigins: [] });
    expect((await handshake(base, 'https://elsewhere.example')).status).toBe(200);
  });

  it('throws on a blank origin', () => {
    expect(() => new SocketIOEventAdapter({ corsOrigins: [' '] })).toThrow(/corsOrigins/);
  });
});
