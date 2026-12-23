import { mayManageRoles } from '../modules/capabilities';
import {
  BrokerRequestError,
  declaredBroker,
  listBrokers as listBrokerStatus,
  runBrokerPass as runPass,
  setBrokerPosition as resetPosition,
  wakeBroker as wake,
} from '../services/broker';
import { getUserRoles } from '../services/user/roles';
import type { LTApiAuth, LTApiResult } from '../types/sdk';

/** A refused broker request as an API result; anything else is a 500. */
function brokerFailure(err: any): LTApiResult {
  if (err instanceof BrokerRequestError) return { status: err.status, error: err.message };
  return { status: 500, error: err?.message ?? 'broker request failed' };
}

async function attempt(status: number, work: () => Promise<unknown>): Promise<LTApiResult> {
  try {
    return { status, data: await work() };
  } catch (err) {
    return brokerFailure(err);
  }
}

const forbidden = (what: string): LTApiResult => ({ status: 403, error: `Forbidden: ${what}` });

/**
 * Holders of one of a broker's `wakeRoles` may wake it, and admins and role managers any broker.
 * The wake roles go first, in one query, since a webhook's caller is usually one of them.
 */
async function mayWake(auth: LTApiAuth, wakeRoles: string[]): Promise<boolean> {
  if (wakeRoles.length && auth.userId) {
    const held = await getUserRoles(auth.userId);
    if (held.some((r) => wakeRoles.includes(r.role))) return true;
  }
  return mayManageRoles(auth);
}

/**
 * Declared brokers and their latest reported state.
 *
 * @returns `{ status: 200, data: { brokers: BrokerStatus[] } }`
 */
export async function listBrokers(): Promise<LTApiResult> {
  try {
    return { status: 200, data: { brokers: await listBrokerStatus() } };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/**
 * Ask the container that runs a broker for a pass soon. The ask folds into the
 * next pass under the broker's `minGap`.
 *
 * @returns `{ status: 202, data: { name, asked: true } }`; 404 when this container does not declare the broker
 */
export async function wakeBroker(input: { name: string }, auth: LTApiAuth): Promise<LTApiResult> {
  try {
    const broker = declaredBroker(input.name);
    if (!(await mayWake(auth, broker.wakeRoles))) return forbidden(`may not wake broker "${broker.name}"`);
    await wake(broker.name);
    return { status: 202, data: { name: broker.name, asked: true } };
  } catch (err) {
    return brokerFailure(err);
  }
}

/**
 * Replace a broker's position. The container that runs it re-leads and reads
 * the new value; a position of null clears it.
 *
 * @returns `{ status: 200, data: { name, position } }`
 */
export async function setBrokerPosition(input: { name: string; position: unknown }, auth: LTApiAuth): Promise<LTApiResult> {
  if (!(await mayManageRoles(auth))) return forbidden('role-management access required');
  return attempt(200, async () => {
    await resetPosition(input.name, input.position ?? null);
    return { name: input.name, position: input.position ?? null };
  });
}

/**
 * Run one pass of a broker on this container and return what it did. For
 * tests and simulations, in process: the container must hold the broker lock.
 *
 * @returns `{ status: 200, data: BrokerPassResult }`; 409 when this container does not hold the lock, 504 when the pass did not finish within `waitMs`
 */
export async function runBrokerPass(input: { name: string; waitMs?: number }, auth: LTApiAuth): Promise<LTApiResult> {
  if (!(await mayManageRoles(auth))) return forbidden('role-management access required');
  return attempt(200, () => runPass(input.name, input.waitMs));
}
