/**
 * The fields a watch may name. Every codec's events carry the line
 * protocol's fields, read from its own schemas, plus what the gateway adds
 * (`kind`, `at`, `machineId`, a progress `step`, an alarm or presence
 * `state`, and `by` and `code` on a withdrawal it gives for a job the machine never took). A codec declares more in `vocabulary`; once it names any path
 * under a field such as `detail` for a kind, only those are known under it.
 */

import { JOB_EVENT, MESSAGE_KIND, bodyFields } from '../../../../lib/machines/protocol';
import { WATCH_KIND } from '../../watch';

export type CodecVocabulary = Readonly<Record<string, readonly string[]>>;

const ADDED = ['kind', 'at', 'machineId'];
const WITHDRAWN_ADDED = ['by', 'code'];
const JOB_KINDS: readonly string[] = [...Object.values(JOB_EVENT), WATCH_KIND.STAGE];

/** The top-level fields every codec's events of `kind` carry. */
export function coreFields(kind: string): string[] {
  if (kind === WATCH_KIND.ALARM) return [...bodyFields(MESSAGE_KIND.ALARM), 'state', ...ADDED];
  if (kind === WATCH_KIND.PRESENCE) return [...bodyFields(MESSAGE_KIND.PRESENCE), 'state', ...ADDED];
  if (!JOB_KINDS.includes(kind)) return [];
  return [
    ...bodyFields(MESSAGE_KIND.JOB), ...ADDED, ...(kind === WATCH_KIND.PROGRESS ? ['step'] : []), ...(kind === WATCH_KIND.WITHDRAWN ? WITHDRAWN_ADDED : []),
  ];
}

/** Whether events of `kind` carry the field at `path`, on a line whose codec declares `vocabulary`. */
export function fieldKnown(kind: string, path: string, vocabulary: CodecVocabulary = {}): boolean {
  const declared = vocabulary[kind] ?? [];
  if (declared.some((d) => d === path || path.startsWith(`${d}.`))) return true;
  const [top] = path.split('.');
  if (!coreFields(kind).includes(top)) return false;
  return top === path || !declared.some((d) => d.startsWith(`${top}.`));
}
