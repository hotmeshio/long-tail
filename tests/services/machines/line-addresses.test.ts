import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { migrate } from '../../../lib/db/migrate';
import { getPool } from '../../../lib/db';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { declareApiLine, deleteLine, getLine } from '../../../services/machines/registry';
import { RegistryAddressBook } from '../../../services/machines/line-addresses';
import type { LineDef } from '../../../lib/machines/line';

const SITE = `addr-${Date.now().toString(36)}`;
const LINE: LineDef = { ...DEMO_FLEET, siteId: SITE, lineId: 'l-1' };
const book = new RegistryAddressBook(LINE);

describe('learned addresses on the line registry', () => {
  beforeAll(async () => {
    await migrate();
    await declareApiLine(LINE);
  }, 30_000);

  afterAll(async () => {
    await getPool().query('DELETE FROM lt_machine_lines WHERE site_id = $1', [SITE]);
  });

  it('a line with nothing learned loads empty', async () => {
    expect(await book.load()).toEqual(new Map());
  });

  it('keeps one address per station, read back by any replica', async () => {
    await book.bind('press-01', 'uuid-a');
    await book.bind('cut-01', 'uuid-b');
    expect(await new RegistryAddressBook(LINE).load()).toEqual(new Map([['press-01', 'uuid-a'], ['cut-01', 'uuid-b']]));
  });

  it('an address belongs to one station: binding it to another moves it', async () => {
    await book.bind('cut-01', 'uuid-a');
    expect(await book.load()).toEqual(new Map([['cut-01', 'uuid-a']]));
  });

  it('a station binds a new address in place of its old one', async () => {
    await book.bind('cut-01', 'uuid-c');
    expect(await book.load()).toEqual(new Map([['cut-01', 'uuid-c']]));
  });

  it('concurrent binds of one address leave it on exactly one station', async () => {
    await Promise.all(['press-01', 'cut-01', 'inspect-01'].map((station) => book.bind(station, 'uuid-shared')));
    const holders = [...(await book.load())].filter(([, address]) => address === 'uuid-shared');
    expect(holders).toHaveLength(1);
  });

  it('refuses a station the line does not have', async () => {
    await expect(book.bind('lathe-99', 'uuid-z')).rejects.toThrow(/lathe-99.*not on/);
  });

  it('a new declaration keeps the addresses, and drops those of a station it removed', async () => {
    await book.bind('press-01', 'uuid-p');
    await book.bind('inspect-01', 'uuid-i');
    const { version } = (await getLine(SITE, 'l-1'))!;
    await declareApiLine({ ...LINE, machines: LINE.machines.filter((m) => m.machineId !== 'inspect-01') }, version);
    const kept = await book.load();
    expect(kept.get('press-01')).toBe('uuid-p');
    expect(kept.has('inspect-01')).toBe(false);
  });

  it('goes with the line when the line is deleted', async () => {
    await deleteLine(SITE, 'l-1');
    expect(await book.load()).toEqual(new Map());
    await expect(book.bind('press-01', 'uuid-p')).rejects.toThrow(/not on/);
  });
});
