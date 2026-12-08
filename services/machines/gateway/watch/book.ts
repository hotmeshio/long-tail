/**
 * The watches open on a line and the machines they read. A watch remembers
 * the keys it took, so its `max` counts and its seed is added once, and the
 * ids of the last events it read, so a message delivered again is read once.
 * The book remembers when it first heard each recent event, so a message
 * heard before a watch opened, then delivered again, is not news to it.
 */

import type { WatchSpec } from '../../watch';
import { cloneView, emptyView, type MachineView } from './machine-view';

export interface WatchTrack {
  id: string;
  machineId: string;
  spec: WatchSpec;
  aggregate: Record<string, unknown>;
  taken: Set<string>;
  /** Ids of the last events read, newest last. */
  recent: string[];
  /** When the row was created (epoch ms); `after` counts from here. */
  createdAt: number;
  /** When this gateway began tracking it (epoch ms); events heard first before this are not news to it. */
  openedAt: number;
  /** A handoff's own items: its arrivals end it, never the watch. */
  handoff?: boolean;
  /** The running values last written on an item, as JSON, so an item carries them only when they change. */
  written?: string;
}

const RECENT_LIMIT = 64;
const HEARD_LIMIT = 256;
const ENDED_LIMIT = 2_000;

export class WatchBook {
  private open = new Map<string, WatchTrack>();
  private ended = new Set<string>();
  /** Keys and running values read back for a row before its watch is tracked again (a takeover). */
  private preloaded = new Map<string, { keys: string[]; aggregate?: Record<string, unknown> }>();
  private views = new Map<string, MachineView>();
  /** Per machine: recent event ids and when the gateway first heard each (epoch ms). */
  private heard = new Map<string, Map<string, number>>();

  view(machineId: string): MachineView {
    let view = this.views.get(machineId);
    if (!view) this.views.set(machineId, view = emptyView());
    return view;
  }

  get(id: string): WatchTrack | undefined {
    return this.open.get(id);
  }

  /** Tracked now, or ended while this gateway remembers. */
  known(id: string): boolean {
    return this.open.has(id) || this.ended.has(id);
  }

  add(track: WatchTrack): void {
    const read = this.preloaded.get(track.id);
    for (const key of read?.keys ?? []) track.taken.add(key);
    if (read?.aggregate) track.aggregate = { ...read.aggregate };
    this.preloaded.delete(track.id);
    this.open.set(track.id, track);
  }

  end(id: string): void {
    this.open.delete(id);
    this.ended.add(id);
    if (this.ended.size > ENDED_LIMIT) this.ended.delete(this.ended.values().next().value!);
  }

  on(machineId: string): WatchTrack[] {
    return [...this.open.values()].filter((w) => w.machineId === machineId);
  }

  all(): WatchTrack[] {
    return [...this.open.values()];
  }

  preload(id: string, keys: string[], aggregate?: Record<string, unknown>): void {
    this.preloaded.set(id, { keys, ...(aggregate ? { aggregate } : {}) });
  }

  /** When the gateway first heard this event from `machineId`; `now` the first time. */
  firstHeard(machineId: string, eventId: string, now: number): number {
    let ids = this.heard.get(machineId);
    if (!ids) this.heard.set(machineId, ids = new Map());
    const at = ids.get(eventId);
    if (at !== undefined) return at;
    ids.set(eventId, now);
    if (ids.size > HEARD_LIMIT) ids.delete(ids.keys().next().value!);
    return now;
  }

  /** Whether the watch has not read this event yet; it has now. */
  firstRead(track: WatchTrack, eventId: string): boolean {
    if (track.recent.includes(eventId)) return false;
    track.recent.push(eventId);
    if (track.recent.length > RECENT_LIMIT) track.recent.shift();
    return true;
  }

  clone(): WatchBook {
    const copy = new WatchBook();
    for (const [id, w] of this.open) copy.open.set(id, { ...w, aggregate: { ...w.aggregate }, taken: new Set(w.taken), recent: [...w.recent] });
    for (const id of this.ended) copy.ended.add(id);
    for (const [id, read] of this.preloaded) copy.preloaded.set(id, { ...read, keys: [...read.keys] });
    for (const [m, v] of this.views) copy.views.set(m, cloneView(v));
    for (const [m, ids] of this.heard) copy.heard.set(m, new Map(ids));
    return copy;
  }
}
