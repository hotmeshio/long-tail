import { isDeepStrictEqual } from 'util';

import { RELEASE_READING_MAX_BYTES } from '../../modules/defaults';
import { ESCALATION_READING_KEYS, READING_OUTCOMES, type LTReleaseReading } from '../../types/escalation';

const READING_FIELDS = new Set(['payload', 'evidence', 'note']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The problem with a release's `reading`, or null when it is usable. */
export function readingError(reading: unknown): string | null {
  if (!isPlainObject(reading)) return 'reading must be an object';
  const extra = Object.keys(reading).filter((k) => !READING_FIELDS.has(k));
  if (extra.length) return `reading has unknown key(s): ${extra.join(', ')}`;
  if (reading.payload === undefined && reading.evidence === undefined && reading.note === undefined) {
    return 'reading needs a payload, evidence or a note';
  }
  if (reading.payload !== undefined && !isPlainObject(reading.payload)) return 'reading.payload must be an object';
  if (reading.note !== undefined && typeof reading.note !== 'string') return 'reading.note must be text';
  if (Buffer.byteLength(JSON.stringify(reading)) > RELEASE_READING_MAX_BYTES) {
    return `reading exceeds ${RELEASE_READING_MAX_BYTES} bytes`;
  }
  return null;
}

/**
 * The outcome stamp for resolving a row that holds a reading with a payload:
 * agreed when the resolution carries every value the reading proposed,
 * otherwise overridden. Empty when the row holds no such reading.
 */
export function readingOutcome(
  metadata: Record<string, any> | null | undefined,
  resolverPayload: Record<string, any>,
): Record<string, string> {
  const reading = metadata?.[ESCALATION_READING_KEYS.READING] as LTReleaseReading | undefined;
  if (!isPlainObject(reading?.payload)) return {};
  const agreed = Object.entries(reading!.payload!).every(([k, v]) => isDeepStrictEqual(resolverPayload?.[k], v));
  return { [ESCALATION_READING_KEYS.OUTCOME]: agreed ? READING_OUTCOMES.AGREED : READING_OUTCOMES.OVERRIDDEN };
}
