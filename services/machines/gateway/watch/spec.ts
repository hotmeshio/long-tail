/**
 * Whether the line can serve a watch: its spec well formed, every field it
 * names one the line's events carry, every reducer one the gateway has. A
 * watch that fails is resolved at once with the reason, so the workflow
 * wakes with it instead of waiting on something that cannot happen.
 */

import { WATCH_REDUCERS, templateFields, watchShapeRefusal, type WatchCondition, type WatchSpec, type WatchWhen } from '../../watch';
import { defaultKey } from './item';
import { fieldKnown, type CodecVocabulary } from './vocabulary';

const STATES: Record<string, (v: unknown) => boolean> = {
  alarm: (v) => v === 'raised' || v === 'none',
  presence: (v) => v === 'online' || v === 'offline',
  ready: (v) => typeof v === 'boolean',
  lastEvent: (v) => typeof v === 'string' || (Array.isArray(v) && v.every((e) => typeof e === 'string')),
};

function unknownField(kind: string, paths: readonly string[], vocabulary: CodecVocabulary): string | undefined {
  return paths.find((p) => !fieldKnown(kind, p, vocabulary));
}

function whenRefusal(kind: string, when: WatchWhen | undefined, vocabulary: CodecVocabulary, at: string): string | null {
  const bad = unknownField(kind, Object.keys(when ?? {}), vocabulary);
  return bad ? `${at}.when names ${bad}, which ${kind} events do not carry` : null;
}

function untilRefusal(c: WatchCondition, vocabulary: CodecVocabulary, at: string): string | null {
  if ('any' in c || 'all' in c) {
    const list = 'any' in c ? c.any : c.all;
    for (const [i, inner] of list.entries()) {
      const why = untilRefusal(inner, vocabulary, `${at}[${i}]`);
      if (why) return why;
    }
    return null;
  }
  if ('on' in c) {
    for (const kind of Array.isArray(c.on) ? c.on : [c.on]) {
      const why = whenRefusal(kind, c.when, vocabulary, at);
      if (why) return why;
    }
    return null;
  }
  if ('is' in c) {
    for (const [key, value] of Object.entries(c.is)) {
      if (!STATES[key]) return `${at}.is names ${key}; one of ${Object.keys(STATES).join(', ')}`;
      if (!STATES[key](value)) return `${at}.is.${key} cannot be ${JSON.stringify(value)}`;
    }
  }
  return null;
}

/** Why the line cannot serve `spec`; null when it can. */
export function specRefusal(spec: unknown, vocabulary: CodecVocabulary, reducers: ReadonlySet<string>): string | null {
  const shape = watchShapeRefusal(spec);
  if (shape) return shape;
  const s = spec as WatchSpec;
  for (const [kind, take] of Object.entries(s.take ?? {})) {
    const named = [...templateFields(take!.key ?? defaultKey(kind)), ...(take!.keep ?? [])];
    const bad = unknownField(kind, named, vocabulary);
    if (bad) return `take.${kind} names ${bad}, which ${kind} events do not carry`;
    const why = whenRefusal(kind, take!.when, vocabulary, `take.${kind}`);
    if (why) return why;
  }
  for (const [name, agg] of Object.entries(s.aggregate ?? {})) {
    if (!WATCH_REDUCERS.includes(agg.reduce) && !reducers.has(agg.reduce)) {
      return `aggregate.${name} reduces with ${agg.reduce}; one of ${[...WATCH_REDUCERS, ...reducers].join(', ')}`;
    }
    const [kind, ...path] = agg.from.split('.');
    if (path.length && !fieldKnown(kind, path.join('.'), vocabulary)) return `aggregate.${name} reads ${agg.from}, which ${kind} events do not carry`;
    const why = whenRefusal(kind, agg.when, vocabulary, `aggregate.${name}`);
    if (why) return why;
  }
  return s.until ? untilRefusal(s.until, vocabulary, 'until') : null;
}
