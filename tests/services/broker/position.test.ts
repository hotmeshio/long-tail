import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { getPool } from '../../../lib/db';
import { migrate } from '../../../lib/db/migrate';
import {
  claimBrokerTerms, encodePosition, resetBrokerPosition, saveBrokerPosition,
} from '../../../services/broker/position';
import { clearHolderStatus } from '../../../services/broker/status';

const MARK = `pos${Date.now()}`;
const name = (n: string) => `${MARK}-${n}`;

async function stored(n: string) {
  const { rows } = await getPool().query('SELECT term, position, holder FROM lt_broker_positions WHERE name = $1', [n]);
  return rows[0];
}

beforeAll(async () => {
  await migrate();
}, 30_000);

afterAll(async () => {
  await getPool().query('DELETE FROM lt_broker_positions WHERE name LIKE $1', [`${MARK}-%`]);
});

describe('broker positions', () => {
  it('claims term 1 for a new broker and a higher term at each claim after', async () => {
    const first = await claimBrokerTerms([name('a'), name('b')]);
    expect(first.get(name('a'))).toEqual({ term: 1, position: null });
    const second = await claimBrokerTerms([name('a')]);
    expect(second.get(name('a'))!.term).toBe(2);
  });

  it('saves under the current term and hands the position to the next holder', async () => {
    const { term } = (await claimBrokerTerms([name('c')])).get(name('c'))!;
    expect(await saveBrokerPosition(name('c'), term, { cursor: 'evt-9' }, 'host-1')).toBe(true);
    expect(await stored(name('c'))).toMatchObject({ position: { cursor: 'evt-9' }, holder: 'host-1' });
    expect((await claimBrokerTerms([name('c')])).get(name('c'))!.position).toEqual({ cursor: 'evt-9' });
  });

  it('refuses a save under a term another holder has replaced', async () => {
    const old = (await claimBrokerTerms([name('d')])).get(name('d'))!.term;
    await claimBrokerTerms([name('d')]);
    expect(await saveBrokerPosition(name('d'), old, { cursor: 'stale' }, 'host-old')).toBe(false);
    expect((await stored(name('d'))).position).toBeNull();
  });

  it('keeps a position when the holder clears its status rows', async () => {
    const { term } = (await claimBrokerTerms([name('e')])).get(name('e'))!;
    await saveBrokerPosition(name('e'), term, 42, 'host-e');
    await clearHolderStatus('host-e', [name('e')]);
    expect((await stored(name('e'))).position).toBe(42);
  });

  it('stores null as no position', async () => {
    const { term } = (await claimBrokerTerms([name('f')])).get(name('f'))!;
    await saveBrokerPosition(name('f'), term, { cursor: 'x' }, 'h');
    await saveBrokerPosition(name('f'), term, null, 'h');
    expect((await stored(name('f'))).position).toBeNull();
  });

  it('a reset replaces the position and ends the holder\'s term', async () => {
    const { term } = (await claimBrokerTerms([name('g')])).get(name('g'))!;
    await resetBrokerPosition(name('g'), { cursor: 'from-ops' });
    expect(await stored(name('g'))).toMatchObject({ term: String(term + 1), position: { cursor: 'from-ops' }, holder: null });
    expect(await saveBrokerPosition(name('g'), term, { cursor: 'mine' }, 'h')).toBe(false);
  });

  it('a reset of a broker never run creates its row', async () => {
    await resetBrokerPosition(name('h'), { offset: 7 });
    expect((await stored(name('h'))).position).toEqual({ offset: 7 });
  });

  it('refuses a position over the size cap or one JSON cannot hold', () => {
    expect(() => encodePosition('feed', 'x'.repeat(9_000))).toThrow('broker "feed": position is 9002 bytes; the limit is 8192');
    expect(() => encodePosition('feed', () => 1)).toThrow('broker "feed": position must be JSON');
    expect(encodePosition('feed', { a: 1 })).toBe('{"a":1}');
    expect(encodePosition('feed', undefined)).toBeNull();
  });
});
