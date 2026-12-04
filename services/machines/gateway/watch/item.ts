/**
 * An event as a watch's item: its key from the take's template, its payload
 * the fields the take keeps. Progress becomes an item only when it crosses
 * another step, so a print reported every second leaves a handful of items.
 */

import { WATCH_KIND, templateFields, type WatchTake } from '../../watch';
import { progressStepOf } from '../lifecycle';
import { matchesWhen, pathOf, pick } from './fields';
import type { WatchEvent } from './events';

/** The key each kind takes when its take names none. */
const DEFAULT_KEY: Record<string, string> = {
  [WATCH_KIND.PROGRESS]: 'progress:{unitId}:{step}',
  [WATCH_KIND.STAGE]: 'stage:{unitId}:{stage}',
  [WATCH_KIND.ALARM]: 'alarm:{alarmId}:{state}:{raisedAt}',
  [WATCH_KIND.PRESENCE]: 'presence:{state}:{at}',
};

export function defaultKey(kind: string): string {
  return DEFAULT_KEY[kind] ?? `${kind}:{unitId}`;
}

/** `template` with each `{field}` replaced by the event's value there; a missing field is empty. */
export function renderKey(template: string, body: Record<string, any>): string {
  let key = template;
  for (const field of templateFields(template)) {
    const value = pathOf(body, field);
    key = key.split(`{${field}}`).join(value === undefined || value === null ? '' : String(value));
  }
  return key;
}

/** The item `take` makes of `event`; null when the event does not match, or progress crossed no new step. */
export function itemFor(take: WatchTake, event: WatchEvent, defaultStep: number): { itemKey: string; payload: Record<string, unknown> } | null {
  if (!matchesWhen(event.body, take.when)) return null;
  let body = event.body;
  if (event.kind === WATCH_KIND.PROGRESS) {
    const step = progressStepOf(body.percent, take.step ?? defaultStep);
    if (step === null) return null;
    body = { ...body, step };
  }
  const itemKey = renderKey(take.key ?? defaultKey(event.kind), body);
  const payload = take.keep ? pick(body, take.keep) : { ...body };
  return { itemKey, payload: { ...payload, kind: event.kind } };
}
