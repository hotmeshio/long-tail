/**
 * Machine messages as the events a watch reads. A job event is its own kind,
 * or `stage` when it names a stage, or both. An alarm carries `state`, raised
 * or cleared; presence carries online or offline. Every event keeps its
 * message body with the machine and the time, and an id a watch remembers so
 * a redelivered message is read once.
 */

import { JOB_EVENT, MESSAGE_KIND, type Envelope, type ParsedTopic } from '../../../../lib/machines/protocol';
import { WATCH_KIND, WATCH_STATE } from '../../watch';

export interface WatchEvent {
  kind: string;
  id: string;
  at: string;
  machineId: string;
  /** The message body, with `kind`, `at`, `machineId` and, for alarms and presence, `state`. */
  body: Record<string, any>;
}

function jobKinds(b: Record<string, any>): string[] {
  if (b.event !== JOB_EVENT.PROGRESS) return typeof b.event === 'string' ? [b.event] : [];
  const kinds = [];
  if (typeof b.percent === 'number' || typeof b.stage !== 'string') kinds.push(WATCH_KIND.PROGRESS);
  if (typeof b.stage === 'string' && b.stage) kinds.push(WATCH_KIND.STAGE);
  return kinds;
}

/** The events one machine message is to a watch; none for a kind no watch reads. */
export function watchEventsOf(parsed: ParsedTopic, env: Envelope | null): WatchEvent[] {
  const machineId = parsed.ident.machineId;
  const at = env?.at ?? new Date().toISOString();
  const b: Record<string, any> = env?.body ?? {};
  const event = (kind: string, extra: Record<string, unknown> = {}, id = env?.id ?? `${kind}:${parsed.key ?? ''}:${at}`): WatchEvent => (
    { kind, id, at, machineId, body: { ...b, ...extra, kind, at, machineId } }
  );
  switch (parsed.kind) {
    case MESSAGE_KIND.JOB: {
      const kinds = jobKinds(b);
      return kinds.map((kind) => event(kind, {}, kinds.length > 1 && env ? `${env.id}:${kind}` : undefined));
    }
    case MESSAGE_KIND.ALARM: {
      const cleared = !env || b.active === false;
      return [event(WATCH_KIND.ALARM, { alarmId: parsed.key ?? b.alarmId, state: cleared ? WATCH_STATE.CLEARED : WATCH_STATE.RAISED })];
    }
    case MESSAGE_KIND.PRESENCE:
      return [event(WATCH_KIND.PRESENCE, { state: b.online === true ? WATCH_STATE.ONLINE : WATCH_STATE.OFFLINE })];
    default:
      return [];
  }
}
