import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { Readable } from 'stream';
import jwt from 'jsonwebtoken';
import type { Server } from 'http';
import type { AddressInfo } from 'net';

const storage = vi.hoisted(() => ({
  createReadStream: vi.fn(async (key: string) => {
    if (key.startsWith('missing')) throw new Error('not found');
    return Readable.from([`body of ${key}`]);
  }),
}));
vi.mock('../../lib/storage', () => ({ getStorageBackend: () => storage }));

import filesRouter from '../../routes/files';
import { createApp } from '../../lib/http';
import { config } from '../../modules/config';

const SECRET = 'files-route-test-secret';
const originalSecret = process.env.JWT_SECRET;
const originalMode = config.LT_FILE_ACTIVE_CONTENT;
let server: Server;
let base: string;

function signed(filePath: string, purpose = 'file-download'): string {
  return `${base}/${filePath}?token=${jwt.sign({ filePath, purpose }, SECRET, { expiresIn: 60 })}`;
}

beforeAll(async () => {
  process.env.JWT_SECRET = SECRET;
  const app = createApp();
  app.use('/api/files', filesRouter);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/files`;
});

afterAll(async () => {
  process.env.JWT_SECRET = originalSecret;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

afterEach(() => {
  config.LT_FILE_ACTIVE_CONTENT = originalMode;
});

describe('GET /api/files', () => {
  it('serves a file with nosniff and a private cache', async () => {
    const res = await fetch(signed('reports/chart.png'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('private, max-age=300');
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(await res.text()).toBe('body of reports/chart.png');
  });

  it('isolates HTML and SVG in a sandbox by default', async () => {
    for (const file of ['reports/page.html', 'reports/logo.svg']) {
      const res = await fetch(signed(file));
      expect({ file, csp: res.headers.get('content-security-policy') }).toEqual({ file, csp: 'sandbox allow-scripts' });
      expect(res.headers.get('content-disposition')).toBeNull();
    }
  });

  it('leaves PDFs and text inline without a sandbox', async () => {
    for (const file of ['docs/card.pdf', 'logs/run.txt']) {
      const res = await fetch(signed(file));
      expect({ file, csp: res.headers.get('content-security-policy') }).toEqual({ file, csp: null });
    }
  });

  it('downloads active types in attachment mode', async () => {
    config.LT_FILE_ACTIVE_CONTENT = 'attachment';
    const res = await fetch(signed('reports/page.html'));
    expect(res.headers.get('content-disposition')).toBe('attachment');
    expect(res.headers.get('content-security-policy')).toBeNull();
  });

  it('serves active types inline in inline mode', async () => {
    config.LT_FILE_ACTIVE_CONTENT = 'inline';
    const res = await fetch(signed('reports/page.html'));
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(res.headers.get('content-disposition')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('refuses a missing, mismatched or wrong-purpose token', async () => {
    expect((await fetch(`${base}/reports/page.html`)).status).toBe(401);
    expect((await fetch(signed('reports/page.html', 'login'))).status).toBe(403);
    const other = signed('reports/other.html').replace('reports/other.html', 'reports/page.html');
    expect((await fetch(other)).status).toBe(403);
  });

  it('answers 404 for a missing file', async () => {
    expect((await fetch(signed('missing/page.html'))).status).toBe(404);
  });
});
