/**
 * Each machine as the gateway last heard it: its last job event, the alarms
 * it has raised and not cleared, whether it is online, whether it said it is
 * ready. A watch's `is` conditions read it, and every watch opens with it as
 * its seed, so a watch parked between two events misses neither.
 */

import { MESSAGE_KIND, type Envelope, type ParsedTopic } from '../../../../lib/machines/protocol';
import { WATCH_SEED, WATCH_STATE } from '../../watch';
import type { WatchEvent } from './events';

export interface MachineView {
  lastEvent?: string;
  lastJob?: WatchEvent;
  alarms: Set<string>;
  online?: boolean;
  ready?: boolean;
  /** When the gateway last heard the machine (ISO 8601). */
  heardAt?: string;
}

export function emptyView(): MachineView {
  return { alarms: new Set() };
}

export function cloneView(v: MachineView): MachineView {
  return { ...v, alarms: new Set(v.alarms) };
}

/** Fold one message into the machine's view; `events` are the message as a watch reads it. */
export function updateView(view: MachineView, parsed: ParsedTopic, env: Envelope | null, events: WatchEvent[]): void {
  const b: Record<string, any> = env?.body ?? {};
  view.heardAt = env?.at ?? new Date().toISOString();
  for (const e of events) {
    if (e.body.state === WATCH_STATE.RAISED) view.alarms.add(e.body.alarmId);
    else if (e.body.state === WATCH_STATE.CLEARED) view.alarms.delete(e.body.alarmId);
    else if (e.body.state === WATCH_STATE.ONLINE || e.body.state === WATCH_STATE.OFFLINE) view.online = e.body.state === WATCH_STATE.ONLINE;
  }
  if (parsed.kind === MESSAGE_KIND.JOB && events.length) {
    view.lastEvent = b.event;
    view.lastJob = events[0];
  }
  if (parsed.kind === MESSAGE_KIND.SNAPSHOT) {
    if (Array.isArray(b.alarms)) view.alarms = new Set(b.alarms.filter((a: unknown): a is string => typeof a === 'string'));
    if (typeof b.ready === 'boolean') view.ready = b.ready;
  }
  if (parsed.kind === MESSAGE_KIND.READY) view.ready = b.ready === true;
}

/** The seed item's payload: the machine as the watch finds it. */
export function seedPayload(view: MachineView): Record<string, unknown> {
  return {
    kind: WATCH_SEED,
    online: view.online ?? null,
    alarms: [...view.alarms],
    ready: view.ready ?? null,
    lastEvent: view.lastEvent ?? null,
    lastJob: view.lastJob?.body ?? null,
    heardAt: view.heardAt ?? null,
  };
}
