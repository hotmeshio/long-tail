/** A watch's spec read as sentences: what ends it, what it keeps, what it tracks. */

export interface Clause {
  /** The condition as the resolution's `matched` names it: `on:started`, `is:alarm=raised`, `after:1d`. */
  code: string;
  /** The same condition in words. */
  text: string;
  /** Nested `any`/`all`. */
  clauses?: Clause[];
  mode?: 'any' | 'all';
}

export interface Ending {
  mode: 'any' | 'all';
  clauses: Clause[];
}

const EVENT_TEXT: Record<string, string> = {
  started: 'a job starts',
  finished: 'a job finishes',
  arrived: 'a unit arrives',
  released: 'a unit is released',
  withdrawn: 'a job is withdrawn',
  'transfer-failed': 'a transfer fails',
  progress: 'progress is reported',
  queued: 'a job is queued',
  bound: 'a carrier is bound',
};

const STATE_TEXT: Record<string, Record<string, string>> = {
  alarm: { raised: 'an alarm is raised', none: 'no alarm is active' },
  presence: { offline: 'it goes offline', online: 'it is online again' },
};

const UNIT_TEXT: Record<string, [string, string]> = {
  s: ['second', 'seconds'],
  m: ['minute', 'minutes'],
  h: ['hour', 'hours'],
  d: ['day', 'days'],
};

const list = (v: unknown): string[] => [v].flat().map(String);
const orJoin = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}` : parts[0] ?? '');

/** `1d` as "a day", `90m` as "90 minutes". */
export function durationText(d: string): string {
  const m = /^(\d+)\s*([smhd])$/.exec(d.trim());
  if (!m) return d;
  const [one, many] = UNIT_TEXT[m[2]];
  return m[1] === '1' ? `a ${one}` : `${m[1]} ${many}`;
}

/** "a day passes", "6 hours pass". */
const passesText = (d: string) => (/^(a|an) /.test(d) ? `${d} passes` : `${d} pass`);

/** An event filtered on one field, read as one phrase: `on: alarm, when: { state: raised }` is "an alarm is raised". */
const EVENT_WHEN_TEXT: Record<string, Record<string, Record<string, string>>> = {
  alarm: { state: { raised: 'an alarm is raised', cleared: 'an alarm clears' } },
};

const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a');

function eventText(events: string[]): string {
  return orJoin(events.map((e) => EVENT_TEXT[e] ?? `${article(e)} ${e} event`));
}

/** The phrase for one event with a one-field filter it names, else null. */
function eventWhenText(events: string[], when: Record<string, unknown> | null): string | null {
  if (events.length !== 1 || !when) return null;
  const entries = Object.entries(when);
  if (entries.length !== 1) return null;
  const [field, value] = entries[0];
  const values = list(value);
  const phrases = values.map((v) => EVENT_WHEN_TEXT[events[0]]?.[field]?.[v]);
  return phrases.every(Boolean) ? orJoin(phrases as string[]) : null;
}

function isText(field: string, value: unknown): string {
  const values = list(value);
  if (field === 'lastEvent') return `its last job event is ${orJoin(values)}, including one heard before this state`;
  if (field === 'ready') return value === false ? 'it is not ready for a job' : 'it is ready for a job';
  const known = STATE_TEXT[field];
  if (known && values.length === 1 && known[values[0]]) return known[values[0]];
  return `${field} is ${orJoin(values)}`;
}

const COMPARE: Record<string, [symbol: string, words: string]> = {
  gt: ['>', 'is above'],
  gte: ['>=', 'reaches'],
  lt: ['<', 'is below'],
  lte: ['<=', 'is at most'],
  eq: ['=', 'is'],
  ne: ['!=', 'is not'],
};

const whenCode = (when: Record<string, unknown>) => Object.entries(when).map(([k, v]) => `${k}=${list(v).join('|')}`).join(',');
const whenText = (when: Record<string, unknown>) => Object.entries(when).map(([k, v]) => `${k} ${orJoin(list(v))}`).join(' and ');

/** Codes read as the resolution's `matched`: `on:finished`, `is:alarm=raised`, `aggregate:stops>=1`, `after:6h`. */
function clausesOf(node: Record<string, unknown>): Clause[] {
  const out: Clause[] = [];
  if (Array.isArray(node.any) || Array.isArray(node.all)) {
    const mode = Array.isArray(node.any) ? 'any' : 'all';
    const children = (node[mode] as unknown[]).flatMap((c) => (c && typeof c === 'object' ? clausesOf(c as Record<string, unknown>) : []));
    out.push({ code: mode, text: mode === 'any' ? 'any of' : 'all of', mode, clauses: children });
    return out;
  }
  if (node.on !== undefined) {
    const when = node.when && typeof node.when === 'object' ? node.when as Record<string, unknown> : null;
    const events = list(node.on);
    out.push({
      code: `on:${events.join('|')}${when ? ` when ${whenCode(when)}` : ''}`,
      text: eventWhenText(events, when) ?? `${eventText(events)}${when ? ` with ${whenText(when)}` : ''}`,
    });
  }
  if (node.is && typeof node.is === 'object') {
    for (const [field, value] of Object.entries(node.is as Record<string, unknown>)) {
      out.push({ code: `is:${field}=${list(value).join('|')}`, text: isText(field, value) });
    }
  }
  if (typeof node.aggregate === 'string') {
    for (const [op, [symbol, words]] of Object.entries(COMPARE)) {
      if (node[op] === undefined) continue;
      out.push({ code: `aggregate:${node.aggregate}${symbol}${String(node[op])}`, text: `${node.aggregate} ${words} ${String(node[op])}` });
    }
  }
  if (node.after !== undefined) out.push({ code: `after:${String(node.after)}`, text: passesText(durationText(String(node.after))) });
  return out;
}

/** The conditions that end a watch, flattened one level: `until: { any: [...] }` reads as "any of" these. */
export function endingOf(until: unknown): Ending | null {
  if (!until || typeof until !== 'object') return null;
  const top = clausesOf(until as Record<string, unknown>);
  if (top.length === 1 && top[0].clauses) return { mode: top[0].mode!, clauses: top[0].clauses };
  return top.length ? { mode: 'all', clauses: top } : null;
}

export interface Kept {
  name: string;
  /** The item key the watch writes, such as `started:{jobId}`. */
  key: string;
  keep: string[];
  step?: number;
}

/** What a watch adds as items, one row per `take` entry. */
export function keptOf(take: unknown): Kept[] {
  if (!take || typeof take !== 'object') return [];
  return Object.entries(take as Record<string, Record<string, unknown>>).map(([name, t]) => ({
    name,
    key: typeof t?.key === 'string' ? t.key : name,
    keep: Array.isArray(t?.keep) ? t.keep.map(String) : [],
    ...(typeof t?.step === 'number' ? { step: t.step } : {}),
  }));
}

export interface Tracked {
  name: string;
  reduce: string;
  from: string;
}

/** The values a watch keeps current between items. */
export function trackedOf(aggregate: unknown): Tracked[] {
  if (!aggregate || typeof aggregate !== 'object') return [];
  return Object.entries(aggregate as Record<string, Record<string, unknown>>).map(([name, a]) => ({
    name,
    reduce: String(a?.reduce ?? 'latest'),
    from: String(a?.from ?? name),
  }));
}

const UNIT_MS: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** `6h` in milliseconds; null when it is not a duration. */
export function durationMs(d: string): number | null {
  const m = /^(\d+)\s*([smhd])$/.exec(d.trim());
  return m ? Number(m[1]) * UNIT_MS[m[2]] : null;
}

/** When an `after:` clause ends the watch: the time it opened plus the duration. Null for any other clause. */
export function deadlineOf(code: string, openedAt: string | null | undefined): string | null {
  const m = /^after:(.+)$/.exec(code);
  const ms = m ? durationMs(m[1]) : null;
  const opened = openedAt ? new Date(openedAt).getTime() : NaN;
  return ms === null || Number.isNaN(opened) ? null : new Date(opened + ms).toISOString();
}

/** What a clause or kept event is about, so it can carry an icon. */
export type ClauseKind = 'job' | 'alarm' | 'offline' | 'online' | 'ready' | 'timer' | 'count' | 'progress' | 'event' | 'state' | 'group';

const EVENT_KIND: Record<string, ClauseKind> = {
  started: 'job', finished: 'job', queued: 'job', withdrawn: 'job', arrived: 'job', released: 'job',
  alarm: 'alarm', progress: 'progress', ready: 'ready',
};

/** The kind of an event a watch hears or keeps, by its name. */
export function eventKind(name: string): ClauseKind {
  return EVENT_KIND[name] ?? 'event';
}

/** The kind of a clause, read from its code. */
export function clauseKind(code: string): ClauseKind {
  if (code === 'any' || code === 'all') return 'group';
  if (code.startsWith('after:')) return 'timer';
  if (code.startsWith('aggregate:')) return 'count';
  if (code.startsWith('is:alarm')) return 'alarm';
  if (code.startsWith('is:presence=offline')) return 'offline';
  if (code.startsWith('is:presence')) return 'online';
  if (code.startsWith('is:ready')) return 'ready';
  if (code.startsWith('is:')) return 'state';
  if (code.startsWith('on:')) return eventKind(code.slice(3).split(/[| ]/)[0]);
  return 'event';
}
