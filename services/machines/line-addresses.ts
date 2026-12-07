/**
 * Learned addresses kept on the line's registry row, so a replica that takes
 * the line over sends to the machines the line already knows. An address
 * belongs to one station: binding it to a station clears it from any other.
 */

import { getPool } from '../../lib/db';
import type { LineDef } from '../../lib/machines/line';
import type { AddressBook } from './gateway/address-book';
import { BIND_LINE_ADDRESS, LOAD_LINE_ADDRESSES } from './registry-sql';

export class RegistryAddressBook implements AddressBook {
  constructor(private readonly line: Pick<LineDef, 'siteId' | 'lineId'>) {}

  async load(): Promise<Map<string, string>> {
    const { siteId, lineId } = this.line;
    const { rows } = await getPool().query<{ machine_id: string; address: string }>(LOAD_LINE_ADDRESSES, [siteId, lineId]);
    return new Map(rows.map((r) => [r.machine_id, r.address]));
  }

  async bind(machineId: string, address: string): Promise<void> {
    const { siteId, lineId } = this.line;
    const { rowCount } = await getPool().query(BIND_LINE_ADDRESS, [siteId, lineId, machineId, address]);
    if (!rowCount) throw new Error(`station "${machineId}" is not on ${siteId}/${lineId} in the line registry`);
  }
}
