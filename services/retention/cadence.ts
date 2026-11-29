import { parseExpression } from 'cron-parser';

import { MIN_SCHEDULE_INTERVAL_MS, SCHEDULE_CADENCE, type ScheduleCadenceKind } from './constants';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const NUMBER = /^\d+$/;
const GAPS_CHECKED = 6;

export interface Cadence {
  kind: ScheduleCadenceKind;
  label: string;
}

const pad = (n: string) => n.padStart(2, '0');

/** A plain-language cadence for a five-field cron evaluated in UTC. */
export function describeCadence(cron: string): Cadence {
  const fields = cron.trim().split(/\s+/);
  const [minute, hour, day, month, weekday] = fields;
  const fixedTime = NUMBER.test(minute ?? '') && NUMBER.test(hour ?? '');
  const time = fixedTime ? `${pad(hour)}:${pad(minute)} UTC` : '';
  if (fields.length === 5 && NUMBER.test(minute) && hour === '*' && day === '*' && month === '*' && weekday === '*') {
    return { kind: SCHEDULE_CADENCE.HOURLY, label: `Hourly at :${pad(minute)}` };
  }
  if (fields.length === 5 && fixedTime && month === '*') {
    if (day === '*' && weekday === '*') return { kind: SCHEDULE_CADENCE.DAILY, label: `Daily at ${time}` };
    if (day === '*' && NUMBER.test(weekday) && Number(weekday) <= 7) {
      return { kind: SCHEDULE_CADENCE.WEEKLY, label: `Weekly on ${WEEKDAYS[Number(weekday)]} at ${time}` };
    }
    if (weekday === '*' && NUMBER.test(day) && Number(day) >= 1 && Number(day) <= 31) {
      return { kind: SCHEDULE_CADENCE.MONTHLY, label: `Monthly on day ${Number(day)} at ${time}` };
    }
  }
  return { kind: SCHEDULE_CADENCE.CUSTOM, label: `Custom: ${cron.trim()}` };
}

/** Problems with a cron expression: five fields, parseable, at most hourly. Empty when valid. */
export function cronProblems(cron: unknown): string[] {
  if (typeof cron !== 'string' || cron.trim().split(/\s+/).length !== 5) {
    return ['cron is a five-field expression: minute hour day month weekday'];
  }
  let times: number[];
  try {
    const interval = parseExpression(cron.trim(), { utc: true });
    times = Array.from({ length: GAPS_CHECKED }, () => interval.next().toDate().getTime());
  } catch {
    return [`cron "${cron}" does not parse`];
  }
  const smallest = Math.min(...times.slice(1).map((t, i) => t - times[i]));
  if (smallest < MIN_SCHEDULE_INTERVAL_MS) {
    return [`cron "${cron}" fires more often than hourly`];
  }
  return [];
}

/** The next fire times after `from`, as ISO 8601 UTC. Empty for an invalid expression. */
export function nextRuns(cron: string, count: number, from: Date = new Date()): string[] {
  try {
    const interval = parseExpression(cron.trim(), { utc: true, currentDate: from });
    return Array.from({ length: count }, () => interval.next().toDate().toISOString());
  } catch {
    return [];
  }
}
