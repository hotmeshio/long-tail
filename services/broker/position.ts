import { getPool } from '../../lib/db';

import { BROKER_POSITION_MAX_BYTES } from './constants';
import { BrokerRequestError } from './errors';
import { CLAIM_BROKER_TERMS, RESET_BROKER_POSITION, SAVE_BROKER_POSITION } from './sql';

/** The term a holder claimed for one broker, and the position it starts from. */
export interface BrokerTerm {
  term: number;
  position: unknown | null;
}

/** The position as stored: SQL null for null, JSON text otherwise. Throws over the size cap. */
export function encodePosition(broker: string, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const json = JSON.stringify(value);
  if (json === undefined) throw new BrokerRequestError(400, `broker "${broker}": position must be JSON`);
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > BROKER_POSITION_MAX_BYTES) {
    throw new BrokerRequestError(400, `broker "${broker}": position is ${bytes} bytes; the limit is ${BROKER_POSITION_MAX_BYTES}`);
  }
  return json;
}

/** Take a new term for each broker. Called by the holder once it has the lock. */
export async function claimBrokerTerms(names: string[]): Promise<Map<string, BrokerTerm>> {
  const { rows } = await getPool().query(CLAIM_BROKER_TERMS, [names]);
  return new Map(rows.map((r) => [r.name as string, { term: Number(r.term), position: r.position ?? null }]));
}

/** Save under `term`. False when the term has moved on and nothing was written. */
export async function saveBrokerPosition(name: string, term: number, value: unknown, holder: string): Promise<boolean> {
  const encoded = encodePosition(name, value);
  const { rowCount } = await getPool().query(SAVE_BROKER_POSITION, [name, term, encoded, holder]);
  return (rowCount ?? 0) > 0;
}

/** Replace a broker's position from outside the holder. Ends the holder's term, so its next save is refused. */
export async function resetBrokerPosition(name: string, value: unknown): Promise<void> {
  await getPool().query(RESET_BROKER_POSITION, [name, encodePosition(name, value)]);
}
