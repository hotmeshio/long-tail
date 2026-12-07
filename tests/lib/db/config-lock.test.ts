import { describe, it, expect, beforeAll } from 'vitest';

import { getPool } from '../../../lib/db';
import { migrate } from '../../../lib/db/migrate';
import { withConfigLock } from '../../../lib/db/config-lock';

describe('withConfigLock', () => {
  beforeAll(async () => {
    await migrate();
  }, 30_000);

  it('runs many callers one at a time, each free to query through the pool', async () => {
    let running = 0;
    let most = 0;
    const callers = Array.from({ length: 40 }, (_, n) => withConfigLock(async () => {
      most = Math.max(most, ++running);
      const { rows } = await getPool().query('SELECT $1::int AS n', [n]);
      running--;
      return rows[0].n as number;
    }));
    expect(await Promise.all(callers)).toEqual(Array.from({ length: 40 }, (_, n) => n));
    expect(most).toBe(1);
  }, 30_000);

  it('gives the next caller its turn after one throws', async () => {
    await expect(withConfigLock(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await withConfigLock(async () => 'done')).toBe('done');
  });
});
