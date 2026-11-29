/**
 * Cadence presets entered in the viewer's local time, stored as a five-field
 * cron evaluated in UTC. Every function takes the local offset from UTC in
 * minutes (east positive) so the conversion is testable in any zone.
 */

export type CadenceKind = 'hourly' | 'daily' | 'weekly' | 'monthly' | 'custom';

export interface CadenceDraft {
  kind: CadenceKind;
  /** Minute past the hour, local (hourly). */
  minute: number;
  /** HH:MM, local (daily, weekly, monthly). */
  time: string;
  /** 0 = Sunday, local (weekly). */
  weekday: number;
  /** 1 to 28, local (monthly). */
  monthDay: number;
  custom: string;
}

export const CADENCE_KINDS: Array<{ key: CadenceKind; label: string }> = [
  { key: 'hourly', label: 'Hourly' },
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'custom', label: 'Custom cron' },
];

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const MONTH_DAY_MAX = 28;

const MINUTES_PER_DAY = 1440;
const CRON_FIELD = /^[\d*/,-]+$/;
const NUMBER = /^\d+$/;

/** The viewer's offset from UTC in minutes, east positive. */
export function localOffsetMinutes(at: Date = new Date()): number {
  return -at.getTimezoneOffset();
}

export const DEFAULT_CADENCE: CadenceDraft = {
  kind: 'daily',
  minute: 0,
  time: '02:00',
  weekday: 0,
  monthDay: 1,
  custom: '0 2 * * *',
};

const pad = (n: number) => String(n).padStart(2, '0');
const mod = (n: number, m: number) => ((n % m) + m) % m;

function parseTime(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h < 24 && m < 60 ? h * 60 + m : null;
}

/** A local minute-of-day shifted to UTC, with how many days it crossed. */
function toUtc(localMinutes: number, offset: number): { minutes: number; dayShift: number } {
  const utc = localMinutes - offset;
  return { minutes: mod(utc, MINUTES_PER_DAY), dayShift: Math.floor(utc / MINUTES_PER_DAY) };
}

export interface CronResult {
  cron: string | null;
  error: string | null;
}

/** The UTC cron for a draft, or the reason it cannot be expressed. */
export function cadenceToCron(draft: CadenceDraft, offset: number): CronResult {
  if (draft.kind === 'custom') {
    const fields = draft.custom.trim().split(/\s+/);
    const valid = fields.length === 5 && fields.every((f) => CRON_FIELD.test(f));
    return valid ? { cron: fields.join(' '), error: null } : { cron: null, error: 'Enter five cron fields: minute hour day month weekday.' };
  }
  if (draft.kind === 'hourly') {
    if (!Number.isInteger(draft.minute) || draft.minute < 0 || draft.minute > 59) {
      return { cron: null, error: 'Choose a minute from 0 to 59.' };
    }
    return { cron: `${mod(draft.minute - offset, 60)} * * * *`, error: null };
  }
  const local = parseTime(draft.time);
  if (local == null) return { cron: null, error: 'Choose a time.' };
  const { minutes, dayShift } = toUtc(local, offset);
  const hm = `${minutes % 60} ${Math.floor(minutes / 60)}`;
  if (draft.kind === 'daily') return { cron: `${hm} * * *`, error: null };
  if (draft.kind === 'weekly') return { cron: `${hm} * * ${mod(draft.weekday + dayShift, 7)}`, error: null };
  const day = draft.monthDay + dayShift;
  if (day < 1 || day > MONTH_DAY_MAX) {
    return { cron: null, error: 'In UTC this time falls on a different day of the month. Choose another day or time.' };
  }
  return { cron: `${hm} ${day} * *`, error: null };
}

/** The preset a stored UTC cron came from, in local terms; anything else opens as custom. */
export function cronToCadence(cron: string, offset: number): CadenceDraft {
  const custom = { ...DEFAULT_CADENCE, kind: 'custom' as const, custom: cron };
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5 || !NUMBER.test(f[0])) return custom;
  const [min, hour, dom, month, dow] = f;
  if (hour === '*' && dom === '*' && month === '*' && dow === '*') {
    return { ...DEFAULT_CADENCE, kind: 'hourly', minute: mod(Number(min) + offset, 60), custom: cron };
  }
  if (!NUMBER.test(hour) || month !== '*') return custom;
  const local = Number(hour) * 60 + Number(min) + offset;
  const minutes = mod(local, MINUTES_PER_DAY);
  const dayShift = Math.floor(local / MINUTES_PER_DAY);
  const time = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  if (dom === '*' && dow === '*') return { ...DEFAULT_CADENCE, kind: 'daily', time, custom: cron };
  if (dom === '*' && NUMBER.test(dow)) {
    return { ...DEFAULT_CADENCE, kind: 'weekly', time, weekday: mod(Number(dow) + dayShift, 7), custom: cron };
  }
  if (NUMBER.test(dom) && dow === '*') {
    const day = Number(dom) + dayShift;
    if (day >= 1 && day <= MONTH_DAY_MAX) return { ...DEFAULT_CADENCE, kind: 'monthly', time, monthDay: day, custom: cron };
  }
  return custom;
}

/** "14:00 UTC · 8:00 AM your time" for a time-of-day cron; null for others. */
export function describeUtcAndLocal(cron: string, offset: number): string | null {
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5 || !NUMBER.test(f[0]) || !NUMBER.test(f[1])) return null;
  const utcMinutes = Number(f[1]) * 60 + Number(f[0]);
  const local = mod(utcMinutes + offset, MINUTES_PER_DAY);
  const localDate = new Date(2000, 0, 1, Math.floor(local / 60), local % 60);
  const localLabel = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(localDate);
  return `${pad(Math.floor(utcMinutes / 60))}:${pad(utcMinutes % 60)} UTC · ${localLabel} your time`;
}
