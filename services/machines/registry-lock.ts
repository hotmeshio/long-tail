/**
 * One fleet changed under its row lock. The read, the change and the write
 * run in one transaction holding the fleet's row, so a concurrent change
 * waits its turn and reads what this one wrote: nothing is lost, and a
 * change that alters nothing writes nothing.
 */

import { isDeepStrictEqual } from 'node:util';

import { getPool } from '../../lib/db';
import { validateLine, type LineDef } from '../../lib/machines/line';
import { LineVersionConflict, searchTextOf, toRecord, type LineRecord } from './registry';
import { LOCK_LINE, WRITE_LOCKED_LINE, WRITE_LOCKED_RULES } from './registry-sql';

/** The fleet after a locked change, and whether the registry changed. */
export interface LockedChange {
  record: LineRecord;
  changed: boolean;
}

/** The next definition from the locked row, or null to leave it. Throwing rolls the transaction back. */
export type FleetChange = (current: LineRecord) => LineDef | null | Promise<LineDef | null>;

/** How a locked change is written: as the API's (the default), or keeping the fleet's owner. */
export interface FleetLockOptions {
  expectedVersion?: number;
  keepOwner?: boolean;
  /** A fleet whose machines join at runtime may hold none yet. */
  allowEmpty?: boolean;
}

/**
 * Change the fleet at `siteId/lineId` under its row lock. Null when there is no such fleet.
 * `expectedVersion` refuses a change made from a stale read (LineVersionConflict).
 */
export async function withFleetLock(siteId: string, lineId: string, change: FleetChange, options: number | FleetLockOptions = {}): Promise<LockedChange | null> {
  const { expectedVersion, keepOwner = false, allowEmpty = false } = typeof options === 'number' ? { expectedVersion: options } : options;
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // 1. Hold the fleet's row
    const { rows } = await client.query(LOCK_LINE, [siteId, lineId]);
    if (!rows.length) {
      await client.query('ROLLBACK');
      return null;
    }
    const current = toRecord(rows[0]);
    if (expectedVersion !== undefined && current.version !== expectedVersion) throw new LineVersionConflict(siteId, lineId, expectedVersion);

    // 2. Change it; an identical definition is no change
    const next = await change(current);
    if (!next || isDeepStrictEqual(JSON.parse(JSON.stringify(next)), current.definition)) {
      await client.query('COMMIT');
      return { record: current, changed: false };
    }

    // 3. Write it, one version on
    const line = validateLine(next, { seed: allowEmpty });
    const written = await client.query(keepOwner ? WRITE_LOCKED_RULES : WRITE_LOCKED_LINE, [siteId, lineId, JSON.stringify(line), searchTextOf(line)]);
    await client.query('COMMIT');
    return { record: toRecord(written.rows[0]), changed: true };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** The fleet rules code declares: the tags its rows carry and the tag tuples its machines may not share. */
const RULE_KEYS = ['facets', 'unique'] as const;

/**
 * Write the rules a code line declares onto a fleet the registry owns. Code owns a fleet's
 * rules and the registry its machines, so a boot brings the rules up to date and leaves the
 * machines as they stand. Rules the stored machines already break are refused.
 */
export async function applyFleetRules(line: LineDef): Promise<LockedChange | null> {
  const declared = RULE_KEYS.filter((key) => line[key] !== undefined);
  if (!declared.length) return null;
  return withFleetLock(line.siteId, line.lineId, (current) => {
    const next: LineDef = { ...current.definition };
    for (const key of declared) (next as unknown as Record<string, unknown>)[key] = line[key];
    return next;
  }, { keepOwner: true, allowEmpty: true });
}
