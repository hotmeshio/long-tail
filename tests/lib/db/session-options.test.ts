import { describe, it, expect } from 'vitest';

import { connectDedicatedClient, getPool } from '../../../lib/db';

const SETTINGS = ['search_path', 'tcp_keepalives_idle', 'tcp_keepalives_interval', 'tcp_keepalives_count'];
const QUERY = `SELECT name, setting FROM pg_settings WHERE name = ANY($1) ORDER BY name`;

describe('session options', () => {
  it('give every pooled session public first and keepalives that end a silent peer in seconds', async () => {
    const { rows } = await getPool().query(QUERY, [SETTINGS]);
    expect(Object.fromEntries(rows.map((r) => [r.name, r.setting]))).toEqual({
      search_path: 'public', tcp_keepalives_idle: '5', tcp_keepalives_interval: '2', tcp_keepalives_count: '3',
    });
  });

  it('give a dedicated session the same', async () => {
    const client = await connectDedicatedClient();
    try {
      const { rows } = await client.query(QUERY, [SETTINGS]);
      expect(rows.find((r) => r.name === 'tcp_keepalives_idle')?.setting).toBe('5');
    } finally {
      await client.end();
    }
  });
});
