import { hostname } from 'os';

import type { BrokerPassResult, BrokerStatus } from '../../types/broker';

import { ensureBrokerBots } from './bots';
import { resolveBrokers, type ResolvedBroker } from './config';
import { BROKER_SIGNAL } from './constants';
import { BrokerRequestError } from './errors';
import { BrokerHost, type StartBrokersInput } from './host';
import { resetBrokerPosition } from './position';
import { clearBrokerSignals, sendBrokerSignal, sendBrokerSignalNow } from './signal';
import { listBrokerStatus } from './status';

export { BrokerHost, type StartBrokersInput } from './host';

let host: BrokerHost | null = null;
let declared = new Map<string, ResolvedBroker>();

/**
 * Start the declared brokers. Resolves once each broker's bot exists and the
 * container is contending for the lock; null when it declares none or only reads.
 * Every container validates the brokers it declares, so it can answer for them.
 */
export async function startBrokers(input: StartBrokersInput): Promise<BrokerHost | null> {
  const { brokers: configs, readonly, clientFor, ...opts } = input;
  if (!configs?.length) return null;
  if (host) throw new Error('brokers are already started');
  const brokers = resolveBrokers(configs);
  declared = new Map(brokers.map((b) => [b.name, b]));
  if (readonly) return null;
  const bots = await ensureBrokerBots(brokers);
  const clients = new Map(brokers.map((b) => [b.name, clientFor(bots.get(b.name) as string)]));
  host = new BrokerHost(brokers, clients, { ...opts, holder: opts.holder ?? `${hostname()}:${process.pid}` });
  host.start();
  return host;
}

export async function stopBrokers(): Promise<void> {
  const current = host;
  host = null;
  declared = new Map();
  clearBrokerSignals();
  await current?.stop();
}

/** How many brokers this container's start config declares. */
export function declaredBrokerCount(): number {
  return declared.size;
}

/** A broker this container declares, with its defaults applied; throws 404 otherwise. */
export function declaredBroker(name: string): ResolvedBroker {
  const broker = declared.get(name);
  if (!broker) throw new BrokerRequestError(404, `broker "${name}" is not declared on this container`);
  return broker;
}

export function listBrokers(): Promise<BrokerStatus[]> {
  return listBrokerStatus();
}

/** Ask the holder for a pass of a declared broker soon, from any container. */
export async function wakeBroker(name: string): Promise<void> {
  declaredBroker(name);
  await sendBrokerSignal(BROKER_SIGNAL.WAKE, name);
}

/**
 * Replace a declared broker's position, from any container; the holder re-leads to pick it up.
 * The signal is never deferred, so a holder that may not have heard it fails the call.
 */
export async function setBrokerPosition(name: string, position: unknown): Promise<void> {
  declaredBroker(name);
  await resetBrokerPosition(name, position);
  try {
    await sendBrokerSignalNow(BROKER_SIGNAL.RESET, name);
  } catch (err) {
    throw Object.assign(new Error(`broker "${name}" position is saved, but its holder was not told; set it again`), { cause: err });
  }
}

/** The longest a demanded pass can take to start and finish: the gap, a backoff wait, and a pass with its grace. */
export function defaultPassWaitMs(broker: ResolvedBroker): number {
  return broker.minGapMs + broker.backoffMaxMs + 2 * broker.timeoutMs;
}

/** Run one pass of a declared broker on this container, which must hold the lock, and return its result. */
export async function runBrokerPass(name: string, waitMs?: number): Promise<BrokerPassResult> {
  const broker = declaredBroker(name);
  if (!host) throw new BrokerRequestError(409, `this container runs no brokers, so it cannot run "${name}"`);
  return host.runPass(name, waitMs ?? defaultPassWaitMs(broker));
}

export { BROKER_LOG, BROKER_STATE, BROKER_WAKE } from './constants';
export { BrokerRequestError } from './errors';
