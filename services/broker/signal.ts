import { getPool } from '../../lib/db';
import { loggerRegistry } from '../../lib/logger';

import { BROKER_LOG, BROKER_SIGNAL_CHANNEL, BROKER_SIGNAL_SEND_GAP_MS, type BrokerSignalKind } from './constants';
import { SEND_BROKER_SIGNAL } from './sql';

interface Slot {
  lastSent: number;
  timer?: ReturnType<typeof setTimeout>;
}

const slots = new Map<string, Slot>();

/** The NOTIFY payload: `<kind>:<broker name>`. */
export function signalPayload(kind: BrokerSignalKind, name: string): string {
  return `${kind}:${name}`;
}

/** The kind and broker a payload names; null for one this version does not read. */
export function parseSignal(payload: string): { kind: string; name: string } | null {
  const at = payload.indexOf(':');
  return at > 0 ? { kind: payload.slice(0, at), name: payload.slice(at + 1) } : null;
}

/** Signal the holder of a broker at once, from any container; throws when the send fails. */
export async function sendBrokerSignalNow(kind: BrokerSignalKind, name: string): Promise<void> {
  await getPool().query(SEND_BROKER_SIGNAL, [BROKER_SIGNAL_CHANNEL, signalPayload(kind, name)]);
}

/**
 * Signal the holder of a broker, from any container. At most one send per
 * broker and kind per gap: the first of a burst goes at once and throws when it
 * fails; the rest fold into one trailing send, which logs a failure.
 */
export async function sendBrokerSignal(kind: BrokerSignalKind, name: string, gapMs = BROKER_SIGNAL_SEND_GAP_MS): Promise<void> {
  const key = signalPayload(kind, name);
  let slot = slots.get(key);
  if (!slot) {
    slot = { lastSent: Number.NEGATIVE_INFINITY };
    slots.set(key, slot);
  }
  if (slot.timer) return;
  const wait = slot.lastSent + gapMs - performance.now();
  if (wait <= 0) {
    slot.lastSent = performance.now();
    await sendBrokerSignalNow(kind, name);
    return;
  }
  const pending = slot;
  pending.timer = setTimeout(() => {
    pending.timer = undefined;
    pending.lastSent = performance.now();
    sendBrokerSignalNow(kind, name).catch((err) => {
      loggerRegistry.warn(BROKER_LOG.SIGNAL_SEND_FAILED, { broker: name, kind, error: (err as Error).message });
    });
  }, wait);
}

/** Drop every trailing send not yet made. */
export function clearBrokerSignals(): void {
  for (const slot of slots.values()) clearTimeout(slot.timer);
  slots.clear();
}
